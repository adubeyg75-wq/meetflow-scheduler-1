import { describe, it, expect } from "vitest";
import { DateTime } from "luxon";
import {
  generateAvailableSlots,
  type EventConfig,
  type AvailabilityRule,
  type AvailabilityException,
  type ExistingBooking,
  type BusyInterval,
} from "../../src/shared/scheduling";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeConfig(overrides: Partial<EventConfig> = {}): EventConfig {
  return {
    durationMinutes: 30,
    bufferMinutes: 0,
    timeZone: "America/New_York",
    minimumNoticeMinutes: 0,
    bookingWindowDays: 60,
    maxBookingsPerDay: 10,
    ...overrides,
  };
}

/**
 * Mon-Fri 09:00-17:00  (schema weekday: 1=Mon … 5=Fri)
 */
function weekdayRules(): AvailabilityRule[] {
  return [1, 2, 3, 4, 5].map((weekday) => ({
    weekday,
    startTime: "09:00",
    endTime: "17:00",
  }));
}

function utc(iso: string): DateTime {
  return DateTime.fromISO(iso, { zone: "utc" });
}

// Calendar for June 2027:
//   Mon  Tue  Wed  Thu  Fri  Sat  Sun
//              1    2    3    4    5    6
//    7    8    9   10   11   12   13
//   14   15   16   17   18   19   20

// ─── Standard weekly availability ─────────────────────────────────────────────

describe("standard weekly availability", () => {
  it("generates 5-minute-aligned slots for a single weekday (Monday)", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig({ timeZone: "America/New_York" });

    // 2027-06-07 is Monday (schema weekday 1)
    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      [],
      [],
      [],
      "2027-06-07",
      "2027-06-07",
      "America/New_York",
      now,
    );

    // 09:00 – 17:00 ET, 30-min duration, 5-min steps.
    // From 09:00 to 16:30 inclusive = (7.5*60/5)+1 = 91 slots.
    expect(slots.length).toBe(91);

    // All slots are 30 minutes long
    for (const s of slots) {
      const start = DateTime.fromISO(s.startAt);
      const end = DateTime.fromISO(s.endAt);
      expect(end.diff(start, "minutes").minutes).toBe(30);
    }

    // First slot: 09:00 EDT = 13:00 UTC
    expect(slots[0]!.startAt).toBe("2027-06-07T13:00:00.000Z");
    // Last slot ends at 17:00 EDT = 21:00 UTC
    expect(slots[slots.length - 1]!.endAt).toBe("2027-06-07T21:00:00.000Z");
  });

  it("returns no slots for a weekend when rules cover weekdays only", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig();

    // 2027-06-05 is Saturday (schema 6), 2027-06-06 is Sunday (schema 0)
    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      [],
      [],
      [],
      "2027-06-05",
      "2027-06-06",
      "America/New_York",
      now,
    );

    expect(slots.length).toBe(0);
  });

  it("returns slots across multiple weekdays", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig();

    // Mon 7 through Fri 11 = 5 weekdays
    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      [],
      [],
      [],
      "2027-06-07",
      "2027-06-11",
      "America/New_York",
      now,
    );

    expect(slots.length).toBe(91 * 5);
  });
});

// ─── Buffer time between slots ────────────────────────────────────────────────

describe("buffer time between slots", () => {
  it("excludes slots that overlap with existing booking buffer", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig({ bufferMinutes: 15 });

    // Existing booking: 10:00-10:30 ET on Mon Jun 7, buffer until 10:45 ET
    const existingBookings: ExistingBooking[] = [
      {
        startAt: "2027-06-07T14:00:00.000Z",   // 10:00 EDT
        bufferUntil: "2027-06-07T14:45:00.000Z", // 10:45 EDT
      },
    ];

    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      [],
      existingBookings,
      [],
      "2027-06-07",
      "2027-06-07",
      "America/New_York",
      now,
    );

    // No slot should start such that it overlaps [10:00, 10:45)
    const bookStart = DateTime.fromISO("2027-06-07T14:00:00.000Z").toMillis();
    const bookBufferEnd = DateTime.fromISO("2027-06-07T14:45:00.000Z").toMillis();

    const overlapping = slots.filter((s) => {
      const start = DateTime.fromISO(s.startAt).toMillis();
      const end = DateTime.fromISO(s.endAt).toMillis();
      return start < bookBufferEnd && end > bookStart;
    });
    expect(overlapping.length).toBe(0);

    // 10:45 ET slot should exist (first after buffer)
    const slot1045 = slots.find(
      (s) => DateTime.fromISO(s.startAt).setZone("America/New_York").toFormat("HH:mm") === "10:45",
    );
    expect(slot1045).toBeDefined();
  });
});

// ─── Minimum scheduling notice ────────────────────────────────────────────────

describe("minimum scheduling notice", () => {
  it("excludes slots within the notice window", () => {
    // "Now" is 2027-06-07 12:00 UTC = 08:00 EDT. Notice = 120 min.
    // Earliest allowed = 10:00 EDT = 14:00 UTC.
    const now = utc("2027-06-07T12:00:00.000Z");
    const config = makeConfig({ minimumNoticeMinutes: 120 });

    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      [],
      [],
      [],
      "2027-06-07",
      "2027-06-07",
      "America/New_York",
      now,
    );

    const minAllowed = utc("2027-06-07T14:00:00.000Z").toMillis();
    for (const s of slots) {
      expect(DateTime.fromISO(s.startAt).toMillis()).toBeGreaterThanOrEqual(minAllowed);
    }

    expect(slots.length).toBeGreaterThan(0);
    const first = DateTime.fromISO(slots[0]!.startAt).setZone("America/New_York");
    expect(first.hour).toBe(10);
    expect(first.minute).toBe(0);
  });

  it("returns no slots when entire day is within notice window", () => {
    // "Now" is 2027-06-07 20:00 UTC = 16:00 EDT. Notice = 120 min.
    // Earliest = 18:00 EDT, but rules end at 17:00. No slots.
    const now = utc("2027-06-07T20:00:00.000Z");
    const config = makeConfig({ minimumNoticeMinutes: 120 });

    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      [],
      [],
      [],
      "2027-06-07",
      "2027-06-07",
      "America/New_York",
      now,
    );

    expect(slots.length).toBe(0);
  });
});

// ─── Blocked exception ────────────────────────────────────────────────────────

describe("availability exceptions", () => {
  it("returns no slots for a blocked date", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig();

    const exceptions: AvailabilityException[] = [
      { date: "2027-06-07", kind: "blocked", intervals: [] },
    ];

    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      exceptions,
      [],
      [],
      "2027-06-07",
      "2027-06-07",
      "America/New_York",
      now,
    );

    expect(slots.length).toBe(0);
  });

  it("uses custom exception intervals instead of weekly rules", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig();

    // Override Monday Jun 7 with reduced hours: 10:00-12:00 only
    const exceptions: AvailabilityException[] = [
      {
        date: "2027-06-07",
        kind: "available",
        intervals: [{ startTime: "10:00", endTime: "12:00" }],
      },
    ];

    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      exceptions,
      [],
      [],
      "2027-06-07",
      "2027-06-07",
      "America/New_York",
      now,
    );

    // 10:00-12:00 ET, 30-min slots, 5-min steps:
    // 10:00, 10:05, ..., 11:30 → (1.5*60/5)+1 = 19 slots
    expect(slots.length).toBe(19);

    for (const s of slots) {
      const start = DateTime.fromISO(s.startAt).setZone("America/New_York");
      expect(start.hour).toBeGreaterThanOrEqual(10);
      const end = DateTime.fromISO(s.endAt).setZone("America/New_York");
      expect(end.hour).toBeLessThanOrEqual(12);
    }
  });
});

// ─── Daily cap ────────────────────────────────────────────────────────────────

describe("daily booking cap", () => {
  it("returns no slots when daily cap is reached", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig({ maxBookingsPerDay: 2 });

    // Two existing bookings on Monday June 7
    const existingBookings: ExistingBooking[] = [
      { startAt: "2027-06-07T13:00:00.000Z", bufferUntil: "2027-06-07T13:30:00.000Z" },
      { startAt: "2027-06-07T15:00:00.000Z", bufferUntil: "2027-06-07T15:30:00.000Z" },
    ];

    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      [],
      existingBookings,
      [],
      "2027-06-07",
      "2027-06-07",
      "America/New_York",
      now,
    );

    expect(slots.length).toBe(0);
  });
});

// ─── Google busy interval ─────────────────────────────────────────────────────

describe("Google busy intervals", () => {
  it("excludes slots overlapping Google Calendar busy times", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig();

    // Google busy: 11:00-12:00 EDT on Monday Jun 7
    const busy: BusyInterval[] = [
      { start: "2027-06-07T15:00:00.000Z", end: "2027-06-07T16:00:00.000Z" },
    ];

    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      [],
      [],
      busy,
      "2027-06-07",
      "2027-06-07",
      "America/New_York",
      now,
    );

    for (const s of slots) {
      const start = DateTime.fromISO(s.startAt).toMillis();
      const end = DateTime.fromISO(s.endAt).toMillis();
      const busyStart = DateTime.fromISO("2027-06-07T15:00:00.000Z").toMillis();
      const busyEnd = DateTime.fromISO("2027-06-07T16:00:00.000Z").toMillis();
      expect(start < busyEnd && end > busyStart).toBe(false);
    }

    // 10:30 ET slot (ends 11:00, just before busy) should exist
    const slot1030 = slots.find(
      (s) => DateTime.fromISO(s.startAt).setZone("America/New_York").toFormat("HH:mm") === "10:30",
    );
    expect(slot1030).toBeDefined();

    // 12:00 ET slot (starts after busy) should exist
    const slot1200 = slots.find(
      (s) => DateTime.fromISO(s.startAt).setZone("America/New_York").toFormat("HH:mm") === "12:00",
    );
    expect(slot1200).toBeDefined();
  });
});

// ─── Booking window ───────────────────────────────────────────────────────────

describe("booking window", () => {
  it("excludes slots beyond the booking window", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig({ bookingWindowDays: 7 });

    // Request extends beyond the 7-day window
    const slots = generateAvailableSlots(
      config,
      weekdayRules(),
      [],
      [],
      [],
      "2027-06-07",
      "2027-06-16",
      "America/New_York",
      now,
    );

    const maxAllowed = now.plus({ days: 7 }).toMillis();
    for (const s of slots) {
      expect(DateTime.fromISO(s.startAt).toMillis()).toBeLessThan(maxAllowed);
    }
  });
});

// ─── Daylight Saving Time ─────────────────────────────────────────────────────

describe("DST transitions", () => {
  it("handles US spring-forward correctly (March 2027)", () => {
    // US DST: 2027-03-14 Sun 02:00 EST → 03:00 EDT.
    const now = utc("2027-03-01T00:00:00.000Z");
    const config = makeConfig({
      timeZone: "America/New_York",
      durationMinutes: 30,
    });

    const rules: AvailabilityRule[] = [
      { weekday: 0, startTime: "01:00", endTime: "04:00" },
    ];

    const slots = generateAvailableSlots(
      config, rules, [], [], [],
      "2027-03-14", "2027-03-14",
      "America/New_York", now,
    );

    expect(slots.length).toBeGreaterThan(0);

    for (const s of slots) {
      expect(DateTime.fromISO(s.startAt).isValid).toBe(true);
    }

    // 01:00 EST = 06:00 UTC; 04:00 EDT = 08:00 UTC → UTC span 06:00-08:00.
    // 30-min slots at 5-min steps: 06:00 … 07:30 = 19 candidates.
    expect(slots.length).toBe(19);
  });

  it("handles US fall-back correctly (November 2027)", () => {
    // US DST: 2027-11-07 Sun 02:00 EDT → 01:00 EST.
    const now = utc("2027-11-01T00:00:00.000Z");
    const config = makeConfig({
      timeZone: "America/New_York",
      durationMinutes: 30,
    });

    const rules: AvailabilityRule[] = [
      { weekday: 0, startTime: "00:00", endTime: "04:00" },
    ];

    const slots = generateAvailableSlots(
      config, rules, [], [], [],
      "2027-11-07", "2027-11-07",
      "America/New_York", now,
    );

    expect(slots.length).toBeGreaterThan(0);

    for (const s of slots) {
      expect(DateTime.fromISO(s.startAt).isValid).toBe(true);
    }

    // 00:00 EDT = 04:00 UTC; 04:00 EST = 09:00 UTC → 5 h = 300 min.
    // 30-min slots at 5-min steps: 04:00 … 08:30 = 55 candidates.
    expect(slots.length).toBe(55);
  });

  it("produces consistent UTC output across visitor timezone boundaries", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig({ timeZone: "Asia/Kolkata" });
    // Tuesday in IST
    const rules: AvailabilityRule[] = [
      { weekday: 2, startTime: "09:00", endTime: "12:00" },
    ];

    // 2027-06-08 is Tuesday
    const slotsNY = generateAvailableSlots(
      config, rules, [], [], [],
      "2027-06-07", "2027-06-08",
      "America/New_York", now,
    );

    const slotsLondon = generateAvailableSlots(
      config, rules, [], [], [],
      "2027-06-08", "2027-06-08",
      "Europe/London", now,
    );

    const nyUtcStarts = new Set(slotsNY.map((s) => DateTime.fromISO(s.startAt).toUTC().toISO()));
    const londonUtcStarts = new Set(slotsLondon.map((s) => DateTime.fromISO(s.startAt).toUTC().toISO()));

    for (const slot of londonUtcStarts) {
      expect(nyUtcStarts.has(slot)).toBe(true);
    }
  });
});

// ─── Edge cases ───────────────────────────────────────────────────────────────

describe("edge cases", () => {
  it("returns empty for invalid host timezone", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig({ timeZone: "Invalid/Zone" });

    const slots = generateAvailableSlots(
      config, weekdayRules(), [], [], [],
      "2027-06-07", "2027-06-07",
      "America/New_York", now,
    );

    expect(slots.length).toBe(0);
  });

  it("returns empty for invalid visitor timezone", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig();

    const slots = generateAvailableSlots(
      config, weekdayRules(), [], [], [],
      "2027-06-07", "2027-06-07",
      "Invalid/Zone", now,
    );

    expect(slots.length).toBe(0);
  });

  it("returns empty when no rules exist for a weekday", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig();

    // 2027-06-07 is Monday (schema 1), but rules only cover Wednesday (schema 3)
    const rules: AvailabilityRule[] = [
      { weekday: 3, startTime: "09:00", endTime: "17:00" },
    ];

    const slots = generateAvailableSlots(
      config, rules, [], [], [],
      "2027-06-07", "2027-06-07",
      "America/New_York", now,
    );

    expect(slots.length).toBe(0);
  });

  it("handles short durations correctly", () => {
    const now = utc("2027-06-01T00:00:00.000Z");
    const config = makeConfig({ durationMinutes: 5 });

    // Monday Jun 7, 09:00-09:30 ET → 6 five-minute slots
    const rules: AvailabilityRule[] = [
      { weekday: 1, startTime: "09:00", endTime: "09:30" },
    ];

    const slots = generateAvailableSlots(
      config, rules, [], [], [],
      "2027-06-07", "2027-06-07",
      "America/New_York", now,
    );

    expect(slots.length).toBe(6);
  });

  it("handles all-day past: returns no slots", () => {
    const now = utc("2027-06-07T23:00:00.000Z");
    const config = makeConfig({ minimumNoticeMinutes: 0 });

    const slots = generateAvailableSlots(
      config, weekdayRules(), [], [], [],
      "2027-06-07", "2027-06-07",
      "America/New_York", now,
    );

    expect(slots.length).toBe(0);
  });
});
