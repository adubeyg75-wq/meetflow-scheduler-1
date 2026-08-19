import type { Context } from "@netlify/functions";
import { getSupabaseServiceClient } from "./_lib/supabase.ts";
import { toErrorResponse, NotFoundError, BadRequestError } from "./_lib/errors.ts";
import { buildCorsHeaders, handleOptions } from "./_lib/cors.ts";

interface PublicEventTypeRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  duration_minutes: number;
  location_type: string;
  time_zone: string;
  is_active: boolean;
  questions: Array<{ label: string; type: string; required: boolean; position: number }>;
  users: { display_name: string } | null;
  calendar_connections: Array<{ status: string }>;
}

export default async function handler(request: Request, context: Context): Promise<Response> {
  const requestId = context.requestId ?? crypto.randomUUID();

  const corsHeaders = buildCorsHeaders(request);
  if (!corsHeaders) {
    return Response.json({ error: { code: "FORBIDDEN" as const, message: "Origin not allowed.", requestId } }, { status: 403 });
  }

  if (request.method === "OPTIONS") {
    return handleOptions(request, corsHeaders);
  }

  try {
    if (request.method !== "GET") {
      throw new BadRequestError("Method not allowed.");
    }

    const url = new URL(request.url);
    const pathSegments = url.pathname
      .replace(/^\/\.netlify\/functions\/event-types-public\/?/, "")
      .split("/")
      .filter(Boolean);

    const slug = pathSegments[0];
    if (!slug) {
      throw new BadRequestError("Missing event slug.");
    }

    const serviceClient = getSupabaseServiceClient();

    const { data: eventType, error: fetchError } = await serviceClient
      .from("event_types")
      .select(
        "id, slug, title, description, duration_minutes, is_active, location_type, time_zone, questions, users(display_name), calendar_connections(status)",
      )
      .eq("slug", slug)
      .is("deleted_at", null)
      .single();

    if (fetchError || !eventType) {
      throw new NotFoundError("Event type not found.");
    }

    const et = eventType as unknown as PublicEventTypeRow;

    if (!et.is_active) {
      throw new NotFoundError("Event type is not available.");
    }

    const hasConnectedCalendar = et.calendar_connections?.some((c) => c.status === "connected");
    if (!hasConnectedCalendar) {
      throw new NotFoundError("This event type is not currently accepting bookings.");
    }

    return Response.json(
      {
        slug: et.slug,
        title: et.title,
        description: et.description,
        durationMinutes: et.duration_minutes,
        locationType: et.location_type,
        timeZone: et.time_zone,
        hostName: et.users?.display_name ?? "Host",
        questions: (et.questions ?? [])
          .slice()
          .sort((a, b) => a.position - b.position)
          .map((q) => ({
            publicId: `q-${q.position}`,
            label: q.label,
            type: q.type,
            required: q.required,
            position: q.position,
          })),
      },
      {
        headers: {
          ...corsHeaders,
          "X-Request-Id": requestId,
          "Cache-Control": "public, max-age=60, s-maxage=120",
        },
      },
    );
  } catch (error) {
    const response = toErrorResponse(error, requestId);
    if (corsHeaders) {
      for (const [key, value] of Object.entries(corsHeaders)) {
        response.headers.set(key, value);
      }
    }
    return response;
  }
}
