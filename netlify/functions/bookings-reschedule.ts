import type { Context } from "@netlify/functions";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { utcInstantSchema } from "../../src/shared/schema.ts";
import { createCalendarClient } from "../../src/lib/google/token-manager.ts";
import { cancelEvent, createEvent, checkFreeBusy } from "../../src/lib/google/calendar-client.ts";
import { requireAuthenticatedUser, getSupabaseServiceClient } from "./_lib/supabase.ts";
import { toErrorResponse, BadRequestError, NotFoundError, ForbiddenError } from "./_lib/errors.ts";
import { parseJsonBody } from "./_lib/request.ts";

const PROVIDER_DEADLINE_MS = 90_000;

const rescheduleRequestSchema = z
  .object({
    bookingId: z.string().uuid(),
    newStartAt: utcInstantSchema,
  })
  .strict();

interface BookingRow {
  readonly id: string;
  readonly public_id: string;
  readonly host_user_id: string;
  readonly event_type_id: string;
  readonly status: string;
  readonly google_event_id: string | null;
  readonly start_at: string;
  readonly end_at: string;
}

interface EventTypeRow {
  readonly id: string;
  readonly user_id: string;
  readonly title: string;
  readonly duration_minutes: number;
  readonly buffer_minutes: number;
  readonly is_active: boolean;
  readonly calendar_connections: ReadonlyArray<{ readonly status: string }>;
}

export default async function handler(request: Request, context: Context): Promise<Response> {
  const requestId = context.requestId ?? crypto.randomUUID();

  try {
    if (request.method !== "POST") {
      throw new BadRequestError("Method not allowed.");
    }

    const user = await requireAuthenticatedUser(request);
    const input = await parseJsonBody(request, rescheduleRequestSchema);

    const serviceClient = getSupabaseServiceClient();

    const { data: bookingData, error: fetchError } = await serviceClient
      .from("bookings")
      .select("id, public_id, host_user_id, event_type_id, status, google_event_id, start_at, end_at")
      .eq("id", input.bookingId)
      .single();

    if (fetchError || !bookingData) {
      throw new NotFoundError("Booking not found.");
    }

    const oldBooking = bookingData as unknown as BookingRow;

    if (oldBooking.host_user_id !== user.id) {
      throw new ForbiddenError("You do not have access to this booking.");
    }

    if (oldBooking.status === "cancelled" || oldBooking.status === "failed") {
      throw new BadRequestError("This booking has already been cancelled or failed.");
    }

    const { data: etData, error: etError } = await serviceClient
      .from("event_types")
      .select("id, user_id, title, duration_minutes, buffer_minutes, is_active, calendar_connections(status)")
      .eq("id", oldBooking.event_type_id)
      .single();

    if (etError || !etData) {
      throw new NotFoundError("Event type not found.");
    }

    const et = etData as unknown as EventTypeRow;

    if (!et.is_active) {
      throw new BadRequestError("This event type is not currently accepting bookings.");
    }

    const connectedCalendar = et.calendar_connections.find((c) => c["status"] === "connected");
    if (!connectedCalendar) {
      throw new BadRequestError("Calendar connection is required.");
    }

    const newStart = new Date(input.newStartAt);
    const durationMs = et.duration_minutes * 60_000;
    const bufferMs = et.buffer_minutes * 60_000;
    const newEnd = new Date(newStart.getTime() + durationMs);
    const newBufferUntil = new Date(newEnd.getTime() + bufferMs);

    const { count: overlapCount } = await serviceClient
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("host_user_id", et.user_id)
      .in("status", ["calendar_pending", "confirmed", "reschedule_pending"])
      .neq("id", oldBooking.id)
      .lt("start_at", newBufferUntil.toISOString())
      .gt("buffer_until", newStart.toISOString());

    if (overlapCount && overlapCount > 0) {
      throw new BadRequestError("The new time slot is no longer available.");
    }

    const oauth2Client = await createCalendarClient(serviceClient, user.id);

    const freeBusyRanges = await checkFreeBusy(
      oauth2Client,
      newStart.toISOString(),
      newEnd.toISOString(),
    );

    const hasConflict = freeBusyRanges.some((busy) => {
      const busyStart = new Date(busy.start);
      const busyEnd = new Date(busy.end);
      return busyStart < newEnd && busyEnd > newStart;
    });

    if (hasConflict) {
      throw new BadRequestError("The new time slot conflicts with an existing calendar event.");
    }

    if (oldBooking.google_event_id) {
      try {
        await cancelEvent(oauth2Client, oldBooking.google_event_id);
      } catch {
        // Google event may already be deleted; continue
      }
    }

    await serviceClient
      .from("bookings")
      .update({
        status: "cancelled",
        cancelled_at: new Date().toISOString(),
        cancel_reason: "Rescheduled by host",
      })
      .eq("id", oldBooking.id)
      .in("status", ["calendar_pending", "confirmed", "reschedule_pending"]);

    const confirmationSecret = randomBytes(32);
    const confirmationSecretHash = createHash("sha256").update(confirmationSecret).digest();
    const confirmationSecretBase64 = confirmationSecret.toString("base64url");

    const idempotencyKey = crypto.randomUUID();
    const fingerprintData = `${oldBooking.host_user_id}:${input.newStartAt}:${et.id}`;
    const requestFingerprint = createHash("sha256").update(fingerprintData).digest();
    const conferenceRequestId = createHash("sha256").update(idempotencyKey).digest("base64url");
    const providerDeadlineAt = new Date(Date.now() + PROVIDER_DEADLINE_MS).toISOString();

    const { data: newBookingData, error: insertError } = await serviceClient
      .from("bookings")
      .insert({
        event_type_id: et.id,
        host_user_id: et.user_id,
        guest_name: oldBooking.host_user_id,
        guest_email: user.email,
        start_at: newStart.toISOString(),
        end_at: newEnd.toISOString(),
        buffer_until: newBufferUntil.toISOString(),
        status: "calendar_pending",
        idempotency_key: idempotencyKey,
        request_fingerprint: requestFingerprint,
        confirmation_secret_hash: confirmationSecretHash,
        google_conference_request_id: conferenceRequestId,
        provider_deadline_at: providerDeadlineAt,
      })
      .select("id, public_id")
      .single();

    if (insertError || !newBookingData) {
      throw new BadRequestError("Failed to create rescheduled booking.");
    }

    const newBooking = newBookingData as unknown as { id: string; public_id: string };

    try {
      const eventResult = await createEvent(oauth2Client, {
        summary: et.title,
        description: "Rescheduled via Meetflow",
        startDateTime: newStart.toISOString(),
        endDateTime: newEnd.toISOString(),
        attendeeEmail: user.email,
        conferenceRequestId,
      });

      await serviceClient
        .from("bookings")
        .update({
          status: "confirmed",
          google_event_id: eventResult.googleEventId,
          meet_url: eventResult.meetUrl,
          provider_operation_attempts: 1,
        })
        .eq("id", newBooking.id);

      await serviceClient.rpc("link_booking_replacement", {
        p_old_booking_id: oldBooking.id,
        p_new_booking_id: newBooking.id,
      });

      return Response.json(
        {
          status: "confirmed",
          bookingId: newBooking.public_id,
          meetUrl: eventResult.meetUrl,
          confirmationSecret: confirmationSecretBase64,
          startAt: newStart.toISOString(),
          endAt: newEnd.toISOString(),
          previousBookingId: oldBooking.public_id,
        },
        {
          status: 201,
          headers: {
            "X-Request-Id": requestId,
            "X-Booking-Confirmation": confirmationSecretBase64,
            "Cache-Control": "no-store",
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
        .eq("id", newBooking.id);

      throw new BadRequestError("Failed to create calendar event for rescheduled booking.");
    }
  } catch (error) {
    return toErrorResponse(error, requestId);
  }
}
