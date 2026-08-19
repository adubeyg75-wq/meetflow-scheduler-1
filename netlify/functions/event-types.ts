import type { Context } from "@netlify/functions";
import { eventTypeInputSchema, eventTypeUpdateSchema, availabilityInputSchema } from "../../src/shared/schema.ts";
import { requireAuthenticatedUser, getSupabaseServiceClient } from "./_lib/supabase.ts";
import { toErrorResponse, NotFoundError, BadRequestError } from "./_lib/errors.ts";
import { parseJsonBody } from "./_lib/request.ts";

function parseFunctionPath(url: URL): string[] {
  const pathname = url.pathname;
  const prefix = "/.netlify/functions/event-types";
  const remainder = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : pathname;
  return remainder.split("/").filter(Boolean);
}

export default async function handler(request: Request, context: Context): Promise<Response> {
  const requestId = context.requestId ?? crypto.randomUUID();

  try {
    const user = await requireAuthenticatedUser(request);
    const url = new URL(request.url);
    const pathParts = parseFunctionPath(url);
    const method = request.method;

    const serviceClient = getSupabaseServiceClient();

    if (method === "GET" && pathParts.length === 0) {
      return handleList(serviceClient, user.id, url, requestId);
    }
    if (method === "POST" && pathParts.length === 0) {
      return handleCreate(request, serviceClient, user.id, requestId);
    }
    if (method === "PATCH" && pathParts.length === 1) {
      return handleUpdate(request, serviceClient, user.id, pathParts[0]!, requestId);
    }
    if (method === "DELETE" && pathParts.length === 1) {
      return handleDelete(serviceClient, user.id, pathParts[0]!, requestId);
    }
    if (method === "GET" && pathParts.length === 2 && pathParts[1] === "availability") {
      return handleGetAvailability(serviceClient, user.id, pathParts[0]!, requestId);
    }
    if (method === "PUT" && pathParts.length === 2 && pathParts[1] === "availability") {
      return handleUpdateAvailability(request, serviceClient, user.id, pathParts[0]!, requestId);
    }

    return toErrorResponse(new NotFoundError("Endpoint not found."), requestId);
  } catch (error) {
    return toErrorResponse(error, requestId);
  }
}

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
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

function serializeEventType(row: EventTypeRow) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    durationMinutes: row.duration_minutes,
    bufferMinutes: row.buffer_minutes,
    locationType: row.location_type,
    timeZone: row.time_zone,
    minimumNoticeMinutes: row.minimum_notice_minutes,
    bookingWindowDays: row.booking_window_days,
    maxBookingsPerDay: row.max_bookings_per_day,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function handleList(
  client: ReturnType<typeof getSupabaseServiceClient>,
  userId: string,
  url: URL,
  requestId: string,
): Promise<Response> {
  const includeInactive = url.searchParams.get("include") === "inactive";
  const limit = Math.min(Number(url.searchParams.get("limit") ?? "25"), 100);
  const cursor = url.searchParams.get("cursor");

  let query = client
    .from("event_types")
    .select("*")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .order("updated_at", { ascending: false })
    .limit(limit + 1);

  if (!includeInactive) {
    query = query.eq("is_active", true);
  }

  if (cursor) {
    query = query.lt("updated_at", cursor);
  }

  const { data, error } = await query;
  if (error) throw error;

  const rows = (data ?? []) as EventTypeRow[];
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? (items.at(-1) as EventTypeRow | undefined)?.updated_at : null;

  return Response.json({
    items: items.map(serializeEventType),
    nextCursor,
  }, { headers: { "X-Request-Id": requestId } });
}

async function handleCreate(
  request: Request,
  client: ReturnType<typeof getSupabaseServiceClient>,
  userId: string,
  requestId: string,
): Promise<Response> {
  const input = await parseJsonBody(request, eventTypeInputSchema);

  const { data: existingSlug } = await client
    .from("event_types")
    .select("id")
    .eq("slug", input.slug)
    .is("deleted_at", null)
    .maybeSingle();

  if (existingSlug) {
    throw new BadRequestError("This slug is already in use.");
  }

  const { data: row, error } = await client
    .from("event_types")
    .insert({
      user_id: userId,
      slug: input.slug,
      title: input.title,
      description: input.description,
      duration_minutes: input.durationMinutes,
      buffer_minutes: input.bufferMinutes,
      location_type: input.locationType,
      time_zone: input.timeZone,
      minimum_notice_minutes: input.minimumNoticeMinutes,
      booking_window_days: input.bookingWindowDays,
      max_bookings_per_day: input.maxBookingsPerDay,
      is_active: input.isActive,
    })
    .select("*")
    .single();

  if (error) throw error;

  if (input.questions.length > 0) {
    const questionRows = input.questions.map((q, index) => ({
      event_type_id: (row as EventTypeRow).id,
      public_id: crypto.randomUUID().replace(/-/g, "").slice(0, 32),
      label: q.label,
      type: q.type,
      required: q.required,
      position: index,
    }));

    const { error: qError } = await client.from("booking_questions").insert(questionRows);
    if (qError) throw qError;
  }

  return Response.json(
    { event: serializeEventType(row as EventTypeRow) },
    { status: 201, headers: { "X-Request-Id": requestId } },
  );
}

async function handleUpdate(
  request: Request,
  client: ReturnType<typeof getSupabaseServiceClient>,
  userId: string,
  eventTypeId: string,
  requestId: string,
): Promise<Response> {
  const input = await parseJsonBody(request, eventTypeUpdateSchema);

  const { data: existing, error: fetchError } = await client
    .from("event_types")
    .select("*")
    .eq("id", eventTypeId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .single();

  if (fetchError || !existing) throw new NotFoundError("Event type not found.");

  if (input.slug && input.slug !== (existing as EventTypeRow).slug) {
    const { data: slugConflict } = await client
      .from("event_types")
      .select("id")
      .eq("slug", input.slug)
      .is("deleted_at", null)
      .neq("id", eventTypeId)
      .maybeSingle();

    if (slugConflict) {
      throw new BadRequestError("This slug is already in use.");
    }
  }

  const updates: Record<string, unknown> = {};
  if (input.title !== undefined) updates["title"] = input.title;
  if (input.description !== undefined) updates["description"] = input.description;
  if (input.slug !== undefined) updates["slug"] = input.slug;
  if (input.durationMinutes !== undefined) updates["duration_minutes"] = input.durationMinutes;
  if (input.bufferMinutes !== undefined) updates["buffer_minutes"] = input.bufferMinutes;
  if (input.locationType !== undefined) updates["location_type"] = input.locationType;
  if (input.timeZone !== undefined) updates["time_zone"] = input.timeZone;
  if (input.minimumNoticeMinutes !== undefined) updates["minimum_notice_minutes"] = input.minimumNoticeMinutes;
  if (input.bookingWindowDays !== undefined) updates["booking_window_days"] = input.bookingWindowDays;
  if (input.maxBookingsPerDay !== undefined) updates["max_bookings_per_day"] = input.maxBookingsPerDay;
  if (input.isActive !== undefined) updates["is_active"] = input.isActive;

  if (Object.keys(updates).length === 0) {
    throw new BadRequestError("No fields to update.");
  }

  const { data: updated, error: updateError } = await client
    .from("event_types")
    .update(updates)
    .eq("id", eventTypeId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .select("*")
    .single();

  if (updateError) throw updateError;

  return Response.json(
    { event: serializeEventType(updated as EventTypeRow) },
    { headers: { "X-Request-Id": requestId } },
  );
}

async function handleDelete(
  client: ReturnType<typeof getSupabaseServiceClient>,
  userId: string,
  eventTypeId: string,
  requestId: string,
): Promise<Response> {
  const { data: existing, error: fetchError } = await client
    .from("event_types")
    .select("id")
    .eq("id", eventTypeId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .single();

  if (fetchError || !existing) throw new NotFoundError("Event type not found.");

  const { count } = await client
    .from("bookings")
    .select("id", { count: "exact", head: true })
    .eq("event_type_id", eventTypeId)
    .in("status", ["calendar_pending", "confirmed", "reschedule_pending"]);

  if (count && count > 0) {
    throw new BadRequestError("Cancel or reschedule all future bookings before deleting this event type.");
  }

  const { error: deleteError } = await client
    .from("event_types")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", eventTypeId)
    .eq("user_id", userId);

  if (deleteError) throw deleteError;

  return new Response(null, {
    status: 204,
    headers: { "X-Request-Id": requestId },
  });
}

async function handleGetAvailability(
  client: ReturnType<typeof getSupabaseServiceClient>,
  userId: string,
  eventTypeId: string,
  requestId: string,
): Promise<Response> {
  const { data: existing, error: fetchError } = await client
    .from("event_types")
    .select("id")
    .eq("id", eventTypeId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .single();

  if (fetchError || !existing) throw new NotFoundError("Event type not found.");

  const [rulesResult, exceptionsResult] = await Promise.all([
    client
      .from("availability_rules")
      .select("weekday, start_time, end_time")
      .eq("event_type_id", eventTypeId)
      .order("weekday")
      .order("start_time"),
    client
      .from("availability_exceptions")
      .select("exception_date, kind, label, availability_exception_intervals(start_time, end_time)")
      .eq("event_type_id", eventTypeId)
      .order("exception_date"),
  ]);

  if (rulesResult.error) throw rulesResult.error;
  if (exceptionsResult.error) throw exceptionsResult.error;

  const rules = (rulesResult.data ?? []).map(
    (r: { weekday: number; start_time: string; end_time: string }) => ({
      weekday: r.weekday,
      startTime: r.start_time.slice(0, 5),
      endTime: r.end_time.slice(0, 5),
    }),
  );

  const exceptions = (exceptionsResult.data ?? []).map(
    (e: {
      exception_date: string;
      kind: string;
      label: string | null;
      availability_exception_intervals: Array<{ start_time: string; end_time: string }>;
    }) => ({
      date: e.exception_date,
      kind: e.kind,
      label: e.label ?? undefined,
      intervals: (e.availability_exception_intervals ?? []).map((i) => ({
        startTime: i.start_time.slice(0, 5),
        endTime: i.end_time.slice(0, 5),
      })),
    }),
  );

  return Response.json(
    { rules, exceptions },
    { headers: { "X-Request-Id": requestId } },
  );
}

async function handleUpdateAvailability(
  request: Request,
  client: ReturnType<typeof getSupabaseServiceClient>,
  userId: string,
  eventTypeId: string,
  requestId: string,
): Promise<Response> {
  const input = await parseJsonBody(request, availabilityInputSchema);

  const { data: existing, error: fetchError } = await client
    .from("event_types")
    .select("id")
    .eq("id", eventTypeId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .single();

  if (fetchError || !existing) throw new NotFoundError("Event type not found.");

  const { error: deleteRulesError } = await client
    .from("availability_rules")
    .delete()
    .eq("event_type_id", eventTypeId);

  if (deleteRulesError) throw deleteRulesError;

  const { error: deleteExceptionsError } = await client
    .from("availability_exceptions")
    .delete()
    .eq("event_type_id", eventTypeId);

  if (deleteExceptionsError) throw deleteExceptionsError;

  if (input.rules.length > 0) {
    const ruleRows = input.rules.map((r) => ({
      event_type_id: eventTypeId,
      weekday: r.weekday,
      start_time: r.startTime + ":00",
      end_time: r.endTime + ":00",
    }));

    const { error: insertRulesError } = await client.from("availability_rules").insert(ruleRows);
    if (insertRulesError) throw insertRulesError;
  }

  if (input.exceptions.length > 0) {
    for (const exc of input.exceptions) {
      const { data: excRow, error: insertExcError } = await client
        .from("availability_exceptions")
        .insert({
          event_type_id: eventTypeId,
          exception_date: exc.date,
          kind: exc.kind,
          label: exc.label ?? null,
        })
        .select("id")
        .single();

      if (insertExcError) throw insertExcError;

      if (exc.kind === "available" && exc.intervals.length > 0) {
        const intervalRows = exc.intervals.map((i) => ({
          exception_id: (excRow as { id: string }).id,
          start_time: i.startTime + ":00",
          end_time: i.endTime + ":00",
        }));

        const { error: insertIntervalError } = await client
          .from("availability_exception_intervals")
          .insert(intervalRows);

        if (insertIntervalError) throw insertIntervalError;
      }
    }
  }

  return Response.json(
    { rules: input.rules, exceptions: input.exceptions },
    { headers: { "X-Request-Id": requestId } },
  );
}
