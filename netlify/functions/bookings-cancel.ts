import type { Context } from "@netlify/functions";
import { requireAuthenticatedUser, getSupabaseServiceClient } from "./_lib/supabase.ts";
import { createCalendarClient } from "../../src/lib/google/token-manager.ts";
import { cancelEvent } from "../../src/lib/google/calendar-client.ts";
import { toErrorResponse, BadRequestError, NotFoundError, ForbiddenError } from "./_lib/errors.ts";
import { parseJsonBody } from "./_lib/request.ts";
import { z } from "zod";

const cancelBookingSchema = z
  .object({
    reason: z.string().max(500).optional(),
  })
  .strict();

interface BookingRow {
  readonly id: string;
  readonly public_id: string;
  readonly host_user_id: string;
  readonly status: string;
  readonly google_event_id: string | null;
}

function parseBookingId(url: URL): string {
  const segments = url.pathname
    .replace(/^\/\.netlify\/functions\/bookings-cancel\/?/, "")
    .split("/")
    .filter(Boolean);
  const id = segments[0];
  if (!id) {
    throw new BadRequestError("Missing booking ID.");
  }
  return id;
}

export default async function handler(request: Request, context: Context): Promise<Response> {
  const requestId = context.requestId ?? crypto.randomUUID();

  try {
    if (request.method !== "POST") {
      throw new BadRequestError("Method not allowed.");
    }

    const user = await requireAuthenticatedUser(request);
    const url = new URL(request.url);
    const bookingId = parseBookingId(url);

    const serviceClient = getSupabaseServiceClient();

    const { data: booking, error: fetchError } = await serviceClient
      .from("bookings")
      .select("id, public_id, host_user_id, status, google_event_id")
      .eq("id", bookingId)
      .single();

    if (fetchError || !booking) {
      throw new NotFoundError("Booking not found.");
    }

    const row = booking as unknown as BookingRow;

    if (row.host_user_id !== user.id) {
      throw new ForbiddenError("You do not have access to this booking.");
    }

    if (row.status === "cancelled" || row.status === "failed") {
      return Response.json(
        { status: row.status, bookingId: row.public_id },
        { headers: { "X-Request-Id": requestId } },
      );
    }

    if (row.status === "confirmed" && row.google_event_id) {
      try {
        const oauth2Client = await createCalendarClient(serviceClient, user.id);
        await cancelEvent(oauth2Client, row.google_event_id);
      } catch {
        // Google event may already be deleted; continue with DB update
      }
    }

    const input = await parseJsonBody(request, cancelBookingSchema).catch(() => ({ reason: undefined }));

    const { error: updateError } = await serviceClient
      .from("bookings")
      .update({
        status: "cancelled",
        cancelled_at: new Date().toISOString(),
        cancel_reason: input.reason ?? null,
      })
      .eq("id", bookingId)
      .in("status", ["calendar_pending", "confirmed", "reschedule_pending"]);

    if (updateError) throw updateError;

    return Response.json(
      { status: "cancelled", bookingId: row.public_id },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (error) {
    return toErrorResponse(error, requestId);
  }
}
