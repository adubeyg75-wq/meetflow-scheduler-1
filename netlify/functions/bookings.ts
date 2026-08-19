import type { Context } from "@netlify/functions";
import { createHash, randomBytes } from "node:crypto";
import { createBookingSchema, idempotencyKeySchema } from "../../src/shared/schema.ts";
import { createCalendarClient } from "../../src/lib/google/token-manager.ts";
import { checkFreeBusy, createEvent } from "../../src/lib/google/calendar-client.ts";
import { getSupabaseServiceClient } from "./_lib/supabase.ts";
import { toErrorResponse, BadRequestError, NotFoundError } from "./_lib/errors.ts";
import { parseJsonBody } from "./_lib/request.ts";
import { enforceBookingRateLimit, extractClientIp } from "./_lib/rate-limit.ts";

const PROVIDER_DEADLINE_MS = 90_000;

const bookingRequestSchema = createBookingSchema.extend({
  idempotencyKey: idempotencyKeySchema,
}).strict();

interface EventTypeRow {
  readonly id: string;
  readonly user_id: string;
  readonly slug: string;
  readonly title: string;
  readonly duration_minutes: number;
  readonly buffer_minutes: number;
  readonly time_zone: string;
  readonly minimum_notice_minutes: number;
  readonly booking_window_days: number;
  readonly max_bookings_per_day: number;
  readonly is_active: boolean;
  readonly calendar_connections: ReadonlyArray<{ readonly status: string }>;
}

interface BookingRow {
  readonly id: string;
  readonly public_id: string;
  readonly status: string;
  readonly start_at: string;
  readonly end_at: string;
  readonly meet_url: string | null;
  readonly google_event_id: string | null;
  readonly confirmation_secret_hash: Buffer;
}

export default async function handler(request: Request, context: Context): Promise<Response> {
  const requestId = context.requestId ?? crypto.randomUUID();

  try {
    if (request.method !== "POST") {
      throw new BadRequestError("Method not allowed.");
    }

    const input = await parseJsonBody(request, bookingRequestSchema);

    const clientIp = extractClientIp(request);
    const rateLimitKey = `${clientIp}:${input.eventSlug}`;
    const rateLimitHeaders = await enforceBookingRateLimit(rateLimitKey);

    const serviceClient = getSupabaseServiceClient();

    const { data: eventType, error: etError } = await serviceClient
      .from("event_types")
      .select("id, user_id, slug, title, duration_minutes, buffer_minutes, time_zone, minimum_notice_minutes, booking_window_days, max_bookings_per_day, is_active, calendar_connections(status)")
      .eq("slug", input.eventSlug)
      .is("deleted_at", null)
      .single();

    if (etError || !eventType) {
      throw new NotFoundError("Event type not found.");
    }

    const et = eventType as unknown as EventTypeRow;

    if (!et.is_active) {
      throw new NotFoundError("This event type is not currently accepting bookings.");
    }

    const connectedCalendar = et.calendar_connections.find((c) => c["status"] === "connected");
    if (!connectedCalendar) {
      throw new BadRequestError("Calendar connection is required for this event type.");
    }

    const { data: existingBooking } = await serviceClient
      .from("bookings")
      .select("id, public_id, status, start_at, end_at, meet_url, google_event_id")
      .eq("event_type_id", et.id)
      .eq("idempotency_key", input.idempotencyKey)
      .maybeSingle();

    if (existingBooking) {
      const existing = existingBooking as unknown as BookingRow;
      if (existing.status === "confirmed") {
        return Response.json(
          {
            status: "confirmed",
            bookingId: existing.public_id,
            meetUrl: existing.meet_url,
          },
          { headers: { "X-Request-Id": requestId, "Cache-Control": "no-store", ...rateLimitHeaders } },
        );
      }
      return Response.json(
        { status: existing.status, bookingId: existing.public_id },
        { status: 202, headers: { "X-Request-Id": requestId, "Cache-Control": "no-store", ...rateLimitHeaders } },
      );
    }

    const requestedStart = new Date(input.startAt);
    const durationMs = et.duration_minutes * 60_000;
    const bufferMs = et.buffer_minutes * 60_000;
    const requestedEnd = new Date(requestedStart.getTime() + durationMs);
    const requestedBufferUntil = new Date(requestedEnd.getTime() + bufferMs);

    const { count: overlapCount } = await serviceClient
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("host_user_id", et.user_id)
      .in("status", ["calendar_pending", "confirmed", "reschedule_pending"])
      .lt("start_at", requestedBufferUntil.toISOString())
      .gt("buffer_until", requestedStart.toISOString());

    if (overlapCount && overlapCount > 0) {
      throw new BadRequestError("This time slot is no longer available.");
    }

    const oauth2Client = await createCalendarClient(serviceClient, et.user_id);

    const freeBusyRanges = await checkFreeBusy(
      oauth2Client,
      requestedStart.toISOString(),
      requestedEnd.toISOString(),
    );

    const hasConflict = freeBusyRanges.some((busy) => {
      const busyStart = new Date(busy.start);
      const busyEnd = new Date(busy.end);
      return busyStart < requestedEnd && busyEnd > requestedStart;
    });

    if (hasConflict) {
      throw new BadRequestError("This time slot conflicts with an existing calendar event.");
    }

    const confirmationSecret = randomBytes(32);
    const confirmationSecretHash = createHash("sha256").update(confirmationSecret).digest();
    const confirmationSecretBase64 = confirmationSecret.toString("base64url");

    const fingerprintData = `${input.guestEmail}:${input.startAt}:${et.id}`;
    const requestFingerprint = createHash("sha256").update(fingerprintData).digest();

    const conferenceRequestId = createHash("sha256")
      .update(input.idempotencyKey)
      .digest("base64url");

    const providerDeadlineAt = new Date(Date.now() + PROVIDER_DEADLINE_MS).toISOString();

    const { data: bookingRow, error: insertError } = await serviceClient
      .from("bookings")
      .insert({
        event_type_id: et.id,
        host_user_id: et.user_id,
        guest_name: input.guestName,
        guest_email: input.guestEmail,
        start_at: requestedStart.toISOString(),
        end_at: requestedEnd.toISOString(),
        buffer_until: requestedBufferUntil.toISOString(),
        status: "calendar_pending",
        idempotency_key: input.idempotencyKey,
        request_fingerprint: requestFingerprint,
        confirmation_secret_hash: confirmationSecretHash,
        google_conference_request_id: conferenceRequestId,
        provider_deadline_at: providerDeadlineAt,
      })
      .select("id, public_id")
      .single();

    if (insertError || !bookingRow) {
      throw new BadRequestError("Failed to create booking. The slot may have been taken.");
    }

    const bookingId = (bookingRow as unknown as { id: string; public_id: string }).id;
    const publicId = (bookingRow as unknown as { id: string; public_id: string }).public_id;

    try {
      const eventResult = await createEvent(oauth2Client, {
        summary: et.title,
        description: `Booked via Meetflow`,
        startDateTime: requestedStart.toISOString(),
        endDateTime: requestedEnd.toISOString(),
        attendeeEmail: input.guestEmail,
        conferenceRequestId,
      });

      await serviceClient
        .from("bookings")
        .update({
          status: "confirmed",
          google_event_id: eventResult.googleEventId,
          meet_url: eventResult.meetUrl,
          provider_operation_attempts: 1,
          last_provider_error_code: null,
        })
        .eq("id", bookingId);

      return Response.json(
        {
          status: "confirmed",
          bookingId: publicId,
          meetUrl: eventResult.meetUrl,
          confirmationSecret: confirmationSecretBase64,
          startAt: requestedStart.toISOString(),
          endAt: requestedEnd.toISOString(),
          guestName: input.guestName,
          guestEmail: input.guestEmail,
        },
        {
          status: 201,
          headers: {
            "X-Request-Id": requestId,
            "X-Booking-Confirmation": confirmationSecretBase64,
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            ...rateLimitHeaders,
          },
        },
      );
    } catch (googleError) {
      const errorCode =
        googleError instanceof Error ? googleError.message.slice(0, 100) : "UNKNOWN_ERROR";

      await serviceClient
        .from("bookings")
        .update({
          status: "failed",
          provider_operation_attempts: 1,
          last_provider_error_code: errorCode,
        })
        .eq("id", bookingId);

      throw new BadRequestError("Failed to create calendar event. Please try again.");
    }
  } catch (error) {
    return toErrorResponse(error, requestId);
  }
}
