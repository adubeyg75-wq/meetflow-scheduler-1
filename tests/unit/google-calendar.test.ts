import { describe, it, expect, vi, beforeEach } from "vitest";

const mockEventsInsert = vi.fn();
const mockEventsDelete = vi.fn();
const mockFreebusyQuery = vi.fn();
const mockSetCredentials = vi.fn();

vi.mock("googleapis", () => ({
  google: {
    calendar: vi.fn(() => ({
      events: { insert: mockEventsInsert, delete: mockEventsDelete },
      freebusy: { query: mockFreebusyQuery },
    })),
    auth: {
      OAuth2: vi.fn(() => ({
        setCredentials: mockSetCredentials,
      })),
    },
  },
}));

vi.mock("../../netlify/functions/_lib/supabase.ts", () => ({
  getSupabaseServiceClient: vi.fn(),
  requireAuthenticatedUser: vi.fn(() =>
    Promise.resolve({ id: "user-1", email: "host@test.com", displayName: "Host" }),
  ),
}));

vi.mock("../../src/lib/google/token-manager.ts", () => ({
  createCalendarClient: vi.fn(() =>
    Promise.resolve({ setCredentials: mockSetCredentials }),
  ),
}));

import { checkFreeBusy, createEvent, cancelEvent } from "../../src/lib/google/calendar-client.ts";

function makeOAuth2Client() {
  return { setCredentials: mockSetCredentials } as unknown as ReturnType<
    (typeof import("googleapis"))["google"]["auth"]["OAuth2"]
  >;
}

describe("Google Calendar client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("createEvent", () => {
    it("uses the correct conferenceRequestId and conferenceData", async () => {
      mockEventsInsert.mockResolvedValue({
        data: {
          id: "google-event-123",
          hangoutLink: "https://meet.google.com/abc-defg-hij",
        },
      });

      const client = makeOAuth2Client();
      const result = await createEvent(client, {
        summary: "Test Meeting",
        description: "A test meeting",
        startDateTime: "2026-09-01T10:00:00Z",
        endDateTime: "2026-09-01T10:30:00Z",
        attendeeEmail: "guest@test.com",
        conferenceRequestId: "deterministic-request-id-abc123",
      });

      expect(result.googleEventId).toBe("google-event-123");
      expect(result.meetUrl).toBe("https://meet.google.com/abc-defg-hij");

      const callArgs = mockEventsInsert.mock.calls[0];
      expect(callArgs).toBeDefined();

      const requestConfig = callArgs![0];
      expect(requestConfig["conferenceDataVersion"]).toBe(1);
      expect(requestConfig["sendUpdates"]).toBe("none");
      expect(requestConfig["requestBody"]["conferenceData"]["createRequest"]["requestId"]).toBe(
        "deterministic-request-id-abc123",
      );
      expect(
        requestConfig["requestBody"]["conferenceData"]["createRequest"]["conferenceSolutionKey"]["type"],
      ).toBe("hangoutsMeet");
    });

    it("returns null meetUrl when Google does not provide hangoutLink", async () => {
      mockEventsInsert.mockResolvedValue({
        data: { id: "event-no-meet", hangoutLink: null },
      });

      const client = makeOAuth2Client();
      const result = await createEvent(client, {
        summary: "No Meet",
        description: "",
        startDateTime: "2026-09-01T10:00:00Z",
        endDateTime: "2026-09-01T10:30:00Z",
        attendeeEmail: "guest@test.com",
        conferenceRequestId: "no-meet-request",
      });

      expect(result.meetUrl).toBeNull();
    });
  });

  describe("checkFreeBusy", () => {
    it("returns busy time ranges from the primary calendar", async () => {
      mockFreebusyQuery.mockResolvedValue({
        data: {
          calendars: {
            primary: {
              busy: [
                { start: "2026-09-01T09:00:00Z", end: "2026-09-01T10:00:00Z" },
                { start: "2026-09-01T14:00:00Z", end: "2026-09-01T15:00:00Z" },
              ],
            },
          },
        },
      });

      const client = makeOAuth2Client();
      const ranges = await checkFreeBusy(
        client,
        "2026-09-01T00:00:00Z",
        "2026-09-01T23:59:59Z",
      );

      expect(ranges).toHaveLength(2);
      expect(ranges[0]!["start"]).toBe("2026-09-01T09:00:00Z");
      expect(ranges[0]!["end"]).toBe("2026-09-01T10:00:00Z");
    });

    it("returns empty array when primary calendar has no busy times", async () => {
      mockFreebusyQuery.mockResolvedValue({
        data: {
          calendars: {
            primary: { busy: [] },
          },
        },
      });

      const client = makeOAuth2Client();
      const ranges = await checkFreeBusy(
        client,
        "2026-09-01T00:00:00Z",
        "2026-09-01T23:59:59Z",
      );

      expect(ranges).toHaveLength(0);
    });

    it("filters out busy periods with missing start or end", async () => {
      mockFreebusyQuery.mockResolvedValue({
        data: {
          calendars: {
            primary: {
              busy: [
                { start: "2026-09-01T09:00:00Z", end: null },
                { start: null, end: "2026-09-01T15:00:00Z" },
                { start: "2026-09-01T14:00:00Z", end: "2026-09-01T15:00:00Z" },
              ],
            },
          },
        },
      });

      const client = makeOAuth2Client();
      const ranges = await checkFreeBusy(
        client,
        "2026-09-01T00:00:00Z",
        "2026-09-01T23:59:59Z",
      );

      expect(ranges).toHaveLength(1);
    });
  });

  describe("cancelEvent", () => {
    it("calls calendar.events.delete with correct parameters", async () => {
      mockEventsDelete.mockResolvedValue({});

      const client = makeOAuth2Client();
      await cancelEvent(client, "google-event-to-delete");

      expect(mockEventsDelete).toHaveBeenCalledOnce();
      const callArgs = mockEventsDelete.mock.calls[0];
      expect(callArgs).toBeDefined();
      expect(callArgs![0]["eventId"]).toBe("google-event-to-delete");
      expect(callArgs![0]["calendarId"]).toBe("primary");
      expect(callArgs![0]["sendUpdates"]).toBe("none");
    });
  });
});

describe("Booking execution flow (contract tests)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calendar_pending -> confirmed: createEvent receives deterministic conferenceRequestId derived from idempotency key", async () => {
    const idempotencyKey = "550e8400-e29b-41d4-a716-446655440000";
    const { createHash } = await import("node:crypto");
    const expectedConferenceRequestId = createHash("sha256")
      .update(idempotencyKey)
      .digest("base64url");

    mockEventsInsert.mockResolvedValue({
      data: {
        id: "google-evt-1",
        hangoutLink: "https://meet.google.com/new-meeting",
      },
    });

    mockFreebusyQuery.mockResolvedValue({
      data: {
        calendars: {
          primary: { busy: [] },
        },
      },
    });

    const handler = (await import("../../netlify/functions/bookings.ts")).default;

    const getSupabaseServiceClient = (await import("../../netlify/functions/_lib/supabase.ts"))
      .getSupabaseServiceClient as ReturnType<typeof vi.fn>;

    let fromCallCount = 0;
    const chains: Array<{
      resolveWith: Record<string, unknown>;
      then?: (resolve: (val: unknown) => void) => void;
    }> = [];

    function makeChain(resolveWith: Record<string, unknown>) {
      const chain: Record<string, unknown> = {};
      const chainObj = chain as unknown as { then?: (resolve: (val: unknown) => void) => void };

      const addMethod = (name: string, returnValue: unknown = chain) => {
        chain[name] = vi.fn().mockReturnValue(returnValue);
      };

      addMethod("select", chain);
      addMethod("insert", chain);
      addMethod("update", chain);
      addMethod("delete", chain);
      addMethod("eq", chain);
      addMethod("neq", chain);
      addMethod("is", chain);
      addMethod("in", chain);
      addMethod("lt", chain);
      addMethod("gt", chain);
      addMethod("gte", chain);
      addMethod("lte", chain);
      addMethod("order", chain);
      addMethod("limit", chain);

      chain["single"] = vi.fn().mockResolvedValue(resolveWith);
      chain["maybeSingle"] = vi.fn().mockResolvedValue(resolveWith);

      chainObj.then = (resolve: (val: unknown) => void) => {
        resolve(resolveWith);
      };

      chains.push({ resolveWith, then: chainObj.then });
      return chain;
    }

    const etChain = makeChain({
      data: {
        id: "et-1",
        user_id: "user-1",
        slug: "quick-chat",
        title: "Quick Chat",
        duration_minutes: 30,
        buffer_minutes: 5,
        time_zone: "America/New_York",
        minimum_notice_minutes: 60,
        booking_window_days: 30,
        max_bookings_per_day: 5,
        is_active: true,
        calendar_connections: [{ status: "connected" }],
      },
      error: null,
    });

    const idempotencyChain = makeChain({ data: null, error: null });
    const overlapChain = makeChain({ data: null, error: null, count: 0 });
    const insertChain = makeChain({ data: { id: "new-bid", public_id: "booking-pub-123" }, error: null });
    const updateChain = makeChain({ error: null });

    fromCallCount = 0;
    getSupabaseServiceClient.mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        fromCallCount++;
        switch (fromCallCount) {
          case 1: return etChain;
          case 2: return idempotencyChain;
          case 3: return overlapChain;
          case 4: return insertChain;
          default: return updateChain;
        }
      }),
    });

    const requestBody = JSON.stringify({
      eventSlug: "quick-chat",
      startAt: "2026-09-01T14:00:00Z",
      guestName: "Test Guest",
      guestEmail: "guest@test.com",
      answers: [],
      website: "",
      idempotencyKey,
    });

    const request = new Request("https://app.example.com/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: requestBody,
    });

    const response = await handler(request, { requestId: "req-1" } as never);

    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(201);

    const insertCall = mockEventsInsert.mock.calls[0];
    expect(insertCall).toBeDefined();
    expect(insertCall![0]["requestBody"]["conferenceData"]["createRequest"]["requestId"]).toBe(
      expectedConferenceRequestId,
    );

    expect(body["status"]).toBe("confirmed");
    expect(body["meetUrl"]).toBe("https://meet.google.com/new-meeting");
    expect(typeof body["confirmationSecret"]).toBe("string");
    expect(response.headers.get("X-Booking-Confirmation")).toBe(body["confirmationSecret"]);
  });

  it("calendar_pending -> failed: returns error when Google API fails, never returns success", async () => {
    mockEventsInsert.mockRejectedValue(new Error("Google API timeout"));

    mockFreebusyQuery.mockResolvedValue({
      data: {
        calendars: {
          primary: { busy: [] },
        },
      },
    });

    const handler = (await import("../../netlify/functions/bookings.ts")).default;

    const getSupabaseServiceClient = (await import("../../netlify/functions/_lib/supabase.ts"))
      .getSupabaseServiceClient as ReturnType<typeof vi.fn>;

    function makeChain(resolveWith: Record<string, unknown>) {
      const chain: Record<string, unknown> = {};
      const chainObj = chain as unknown as { then?: (resolve: (val: unknown) => void) => void };

      const addMethod = (name: string, returnValue: unknown = chain) => {
        chain[name] = vi.fn().mockReturnValue(returnValue);
      };

      addMethod("select", chain);
      addMethod("insert", chain);
      addMethod("update", chain);
      addMethod("delete", chain);
      addMethod("eq", chain);
      addMethod("neq", chain);
      addMethod("is", chain);
      addMethod("in", chain);
      addMethod("lt", chain);
      addMethod("gt", chain);
      addMethod("gte", chain);
      addMethod("lte", chain);
      addMethod("order", chain);
      addMethod("limit", chain);

      chain["single"] = vi.fn().mockResolvedValue(resolveWith);
      chain["maybeSingle"] = vi.fn().mockResolvedValue(resolveWith);

      chainObj.then = (resolve: (val: unknown) => void) => {
        resolve(resolveWith);
      };

      return chain;
    }

    const etChain = makeChain({
      data: {
        id: "et-1",
        user_id: "user-1",
        slug: "quick-chat",
        title: "Quick Chat",
        duration_minutes: 30,
        buffer_minutes: 5,
        time_zone: "America/New_York",
        minimum_notice_minutes: 60,
        booking_window_days: 30,
        max_bookings_per_day: 5,
        is_active: true,
        calendar_connections: [{ status: "connected" }],
      },
      error: null,
    });

    const idempotencyChain = makeChain({ data: null, error: null });
    const overlapChain = makeChain({ data: null, error: null, count: 0 });
    const insertChain = makeChain({ data: { id: "fail-bid", public_id: "booking-fail-123" }, error: null });
    const updateChain = makeChain({ error: null });

    let fromCallCount = 0;
    getSupabaseServiceClient.mockReturnValue({
      from: vi.fn().mockImplementation(() => {
        fromCallCount++;
        switch (fromCallCount) {
          case 1: return etChain;
          case 2: return idempotencyChain;
          case 3: return overlapChain;
          case 4: return insertChain;
          default: return updateChain;
        }
      }),
    });

    const requestBody = JSON.stringify({
      eventSlug: "quick-chat",
      startAt: "2026-09-01T14:00:00Z",
      guestName: "Test Guest",
      guestEmail: "guest@test.com",
      answers: [],
      website: "",
      idempotencyKey: "550e8400-e29b-41d4-a716-446655440001",
    });

    const request = new Request("https://app.example.com/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: requestBody,
    });

    const response = await handler(request, { requestId: "req-2" } as never);
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(body["status"]).not.toBe("confirmed");
    expect(body["meetUrl"]).toBeUndefined();

    expect(body["error"]).toBeDefined();
    const error = body["error"] as Record<string, unknown>;
    expect(error["code"]).toBe("INVALID_INPUT");
  });
});
