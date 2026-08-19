import { DateTime, Duration, IANAZone } from "luxon";

export interface EventConfig {
  readonly durationMinutes: number;
  readonly bufferMinutes: number;
  readonly timeZone: string;
  readonly minimumNoticeMinutes: number;
  readonly bookingWindowDays: number;
  readonly maxBookingsPerDay: number;
}

export interface AvailabilityRule {
  readonly weekday: number;
  readonly startTime: string;
  readonly endTime: string;
}

export interface AvailabilityException {
  readonly date: string;
  readonly kind: "blocked" | "available";
  readonly intervals: ReadonlyArray<Readonly<{ startTime: string; endTime: string }>>;
}

export interface ExistingBooking {
  readonly startAt: string;
  readonly bufferUntil: string;
}

export interface BusyInterval {
  readonly start: string;
  readonly end: string;
}

export interface SlotRange {
  readonly startAt: string;
  readonly endAt: string;
}

const FIVE_MINUTES = Duration.fromObject({ minutes: 5 });

function isValidIANAZone(zone: string): boolean {
  return IANAZone.isValidZone(zone);
}

function toWeekdayLuxon(isoDate: string, zone: string): number {
  const dt = DateTime.fromISO(isoDate, { zone });
  const luxonWeekday = dt.weekday;
  return luxonWeekday === 7 ? 0 : luxonWeekday;
}

function parseLocalTime(
  dateStr: string,
  timeStr: string,
  zone: string,
): DateTime | null {
  const [hours, minutes] = timeStr.split(":").map(Number);
  if (hours === undefined || minutes === undefined) return null;

  const dt = DateTime.fromObject(
    { year: 0, month: 1, day: 1, hour: hours, minute: minutes, second: 0, millisecond: 0 },
    { zone },
  );

  const isoDate = DateTime.fromISO(dateStr, { zone });
  const combined = isoDate.set({
    hour: dt.hour,
    minute: dt.minute,
    second: 0,
    millisecond: 0,
  });

  return combined.isValid ? combined : null;
}

function intervalsOverlap(
  aStart: DateTime,
  aEnd: DateTime,
  bStart: DateTime,
  bEnd: DateTime,
): boolean {
  return aStart < bEnd && aEnd > bStart;
}

/**
 * Pure slot-generation function.
 * All date/time inputs and outputs are UTC ISO-8601 strings.
 * `nowUtc` allows deterministic testing; defaults to current time.
 */
export function generateAvailableSlots(
  config: EventConfig,
  rules: ReadonlyArray<AvailabilityRule>,
  exceptions: ReadonlyArray<AvailabilityException>,
  existingBookings: ReadonlyArray<ExistingBooking>,
  googleBusyIntervals: ReadonlyArray<BusyInterval>,
  requestFromDate: string,
  requestToDate: string,
  visitorTimeZone: string,
  nowUtc?: DateTime,
): SlotRange[] {
  if (!isValidIANAZone(config.timeZone)) return [];
  if (!isValidIANAZone(visitorTimeZone)) return [];

  const now = (nowUtc ?? DateTime.now()).toUTC();
  const utcRangeStart = DateTime.fromISO(requestFromDate, { zone: visitorTimeZone })
    .startOf("day")
    .toUTC();
  const utcRangeEnd = DateTime.fromISO(requestToDate, { zone: visitorTimeZone })
    .endOf("day")
    .toUTC();

  const hostZone = config.timeZone;
  const hostStartDate = utcRangeStart.setZone(hostZone).startOf("day");
  const hostEndDate = utcRangeEnd.setZone(hostZone).startOf("day");

  const duration = Duration.fromObject({ minutes: config.durationMinutes });
  const noticeDuration = Duration.fromObject({ minutes: config.minimumNoticeMinutes });
  const windowDuration = Duration.fromObject({ days: config.bookingWindowDays });
  const earliestAllowed = now.plus(noticeDuration);
  const latestAllowed = now.plus(windowDuration);

  const parsedBookings = existingBookings.map((b) => ({
    start: DateTime.fromISO(b.startAt),
    bufferUntil: DateTime.fromISO(b.bufferUntil),
  }));

  const parsedBusy = googleBusyIntervals.map((b) => ({
    start: DateTime.fromISO(b.start),
    end: DateTime.fromISO(b.end),
  }));

  const slots: SlotRange[] = [];

  let hostDate = hostStartDate;
  while (hostDate <= hostEndDate) {
    const dateStr = hostDate.toISODate();
    if (!dateStr) {
      hostDate = hostDate.plus({ days: 1 });
      continue;
    }

    const weekday = toWeekdayLuxon(dateStr, hostZone);
    const exception = exceptions.find((e) => e.date === dateStr);

    let intervals: ReadonlyArray<{ startTime: string; endTime: string }>;

    if (exception?.kind === "blocked") {
      hostDate = hostDate.plus({ days: 1 });
      continue;
    } else if (exception?.kind === "available") {
      intervals = exception.intervals;
    } else {
      intervals = rules.filter((r) => r.weekday === weekday);
    }

    let dailyBookingCount = 0;
    for (const b of parsedBookings) {
      const bHostDate = b.start.setZone(hostZone).toISODate();
      if (bHostDate === dateStr) {
        dailyBookingCount++;
      }
    }

    if (dailyBookingCount >= config.maxBookingsPerDay) {
      hostDate = hostDate.plus({ days: 1 });
      continue;
    }

    for (const interval of intervals) {
      const localStart = parseLocalTime(dateStr, interval.startTime, hostZone);
      const localEnd = parseLocalTime(dateStr, interval.endTime, hostZone);

      if (!localStart || !localEnd || localStart >= localEnd) continue;

      const utcIntervalStart = localStart.toUTC();
      const utcIntervalEnd = localEnd.toUTC();

      let candidate = utcIntervalStart;
      const maxCandidate = utcIntervalEnd.minus(duration);

      while (candidate <= maxCandidate) {
        const slotEnd = candidate.plus(duration);

        if (candidate >= earliestAllowed && candidate < latestAllowed) {
          const overlapsExisting = parsedBookings.some((b) =>
            intervalsOverlap(candidate, slotEnd, b.start, b.bufferUntil),
          );

          const overlapsBusy = parsedBusy.some((b) =>
            intervalsOverlap(candidate, slotEnd, b.start, b.end),
          );

          if (!overlapsExisting && !overlapsBusy) {
            const startIso = candidate.toISO();
            const endIso = slotEnd.toISO();

            if (startIso && endIso) {
              slots.push({ startAt: startIso, endAt: endIso });
            }
          }
        }

        candidate = candidate.plus(FIVE_MINUTES);

        if (candidate.toMillis() === candidate.minus(FIVE_MINUTES).toMillis()) {
          break;
        }
      }
    }

    hostDate = hostDate.plus({ days: 1 });
  }

  return slots.sort((a, b) => a.startAt.localeCompare(b.startAt));
}
