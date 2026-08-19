import type { Context } from "@netlify/functions";
import { availabilityQuerySchema } from "../../src/shared/schema.ts";
import { generateAvailableSlots, type EventConfig, type AvailabilityRule, type AvailabilityException, type ExistingBooking, type BusyInterval } from "../../src/shared/scheduling.ts";
import { getSupabaseServiceClient } from "./_lib/supabase.ts";
import { toErrorResponse, NotFoundError, BadRequestError } from "./_lib/errors.ts";
import { parseSearchParams } from "./_lib/request.ts";

interface EventTypeRow {
  id: string;
  user_id: string;
  slug: string;
  title: string;
  description: string;
  duration_minutes: number;
  buffer_minutes: number;
  location_type: string;
  time_zone: string;
  minimum_notice_minutes: number;
  booking_window_days: number;
  max_bookings_per_day: number;
  is_active: boolean;
  calendar_connections: { status: string }[];
}

interface RuleRow {
  weekday: number;
  start_time: string;
  end_time: string;
}

interface ExceptionRow {
  exception_date: string;
  kind: string;
  label: string | null;
  availability_exception_intervals: Array<{ start_time: string; end_time: string }>;
}

interface BookingRow {
  start_at: string;
  buffer_until: string;
}

export default async function handler(request: Request, context: Context): Promise<Response> {
  const requestId = context.requestId ?? crypto.randomUUID();

  try {
    if (request.method !== "GET") {
      throw new NotFoundError("Method not allowed.");
    }

    const url = new URL(request.url);
    const pathSegments = url.pathname
      .replace(/^\/\.netlify\/functions\/availability\/?/, "")
      .split("/")
      .filter(Boolean);

    const slug = pathSegments[0];
    if (!slug) {
      throw new BadRequestError("Missing event slug.");
    }

    const query = parseSearchParams(url, availabilityQuerySchema);

    const serviceClient = getSupabaseServiceClient();

    const { data: eventType, error: fetchError } = await serviceClient
      .from("event_types")
      .select(
        "id, slug, title, description, duration_minutes, buffer_minutes, location_type, time_zone, minimum_notice_minutes, booking_window_days, max_bookings_per_day, is_active, calendar_connections(status)",
      )
      .eq("slug", slug)
      .is("deleted_at", null)
      .single();

    if (fetchError || !eventType) {
      throw new NotFoundError("Event type not found.");
    }

    const et = eventType as unknown as EventTypeRow;

    if (!et.is_active) {
      throw new NotFoundError("Event type is not available.");
    }

    const hasConnectedCalendar = et.calendar_connections?.some((c) => c.status === "connected");
    if (!hasConnectedCalendar) {
      throw new NotFoundError("Calendar connection is required.");
    }

    const eventConfig: EventConfig = {
      durationMinutes: et.duration_minutes,
      bufferMinutes: et.buffer_minutes,
      timeZone: et.time_zone,
      minimumNoticeMinutes: et.minimum_notice_minutes,
      bookingWindowDays: et.booking_window_days,
      maxBookingsPerDay: et.max_bookings_per_day,
    };

    const [rulesResult, exceptionsResult, bookingsResult] = await Promise.all([
      serviceClient
        .from("availability_rules")
        .select("weekday, start_time, end_time")
        .eq("event_type_id", et.id)
        .order("weekday")
        .order("start_time"),
      serviceClient
        .from("availability_exceptions")
        .select("exception_date, kind, label, availability_exception_intervals(start_time, end_time)")
        .eq("event_type_id", et.id)
        .gte("exception_date", query.from)
        .lte("exception_date", query.to),
      serviceClient
        .from("bookings")
        .select("start_at, buffer_until")
        .eq("event_type_id", et.id)
        .eq("host_user_id", et.user_id)
        .in("status", ["calendar_pending", "confirmed", "reschedule_pending"])
        .gte("start_at", new Date(`${query.from}T00:00:00Z`).toISOString())
        .lte("start_at", new Date(`${query.to}T23:59:59Z`).toISOString()),
    ]);

    if (rulesResult.error) throw rulesResult.error;
    if (exceptionsResult.error) throw exceptionsResult.error;
    if (bookingsResult.error) throw bookingsResult.error;

    const rules: AvailabilityRule[] = (rulesResult.data as RuleRow[] | null ?? []).map((r) => ({
      weekday: r.weekday,
      startTime: String(r.start_time).slice(0, 5),
      endTime: String(r.end_time).slice(0, 5),
    }));

    const exceptions: AvailabilityException[] = (exceptionsResult.data as ExceptionRow[] | null ?? []).map((e) => ({
      date: e.exception_date,
      kind: e.kind as "blocked" | "available",
      intervals: (e.availability_exception_intervals ?? []).map((i) => ({
        startTime: String(i.start_time).slice(0, 5),
        endTime: String(i.end_time).slice(0, 5),
      })),
    }));

    const existingBookings: ExistingBooking[] = (bookingsResult.data as BookingRow[] | null ?? []).map((b) => ({
      startAt: b.start_at,
      bufferUntil: b.buffer_until,
    }));

    const googleBusyIntervals: BusyInterval[] = [];

    const slots = generateAvailableSlots(
      eventConfig,
      rules,
      exceptions,
      existingBookings,
      googleBusyIntervals,
      query.from,
      query.to,
      query.timeZone,
    );

    return Response.json(
      {
        event: {
          slug: et.slug,
          hostTimeZone: et.time_zone,
          displayTimeZone: query.timeZone,
          durationMinutes: et.duration_minutes,
        },
        slots,
      },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (error) {
    return toErrorResponse(error, requestId);
  }
}
