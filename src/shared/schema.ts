import { z } from "zod";

export const uuidSchema = z.uuid();
export const publicSlugSchema = z
  .string()
  .min(3)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lower-case letters, numbers, and single hyphens.");
export const ianaTimeZoneSchema = z.string().min(1).max(64).refine(
  (value) => {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: value });
      return true;
    } catch {
      return false;
    }
  },
  { message: "Use a valid IANA time zone." },
);
export const utcInstantSchema = z.iso.datetime({ offset: true });
export const opaquePublicIdSchema = z.string().min(20).max(128).regex(/^[A-Za-z0-9_-]+$/);
export const idempotencyKeySchema = z.uuid();
export const confirmationSecretSchema = z.string().min(43).max(128).regex(/^[A-Za-z0-9_-]+$/);
export const plainTextSchema = (maximum: number) => z.string().trim().max(maximum);

export const bookingQuestionSchema = z
  .object({
    label: plainTextSchema(200).min(1),
    type: z.enum(["text", "textarea"]),
    required: z.boolean(),
    position: z.number().int().min(0).max(9),
  })
  .strict();

export const eventTypeInputSchema = z
  .object({
    title: plainTextSchema(120).min(1),
    description: plainTextSchema(2_000).default(""),
    slug: publicSlugSchema,
    durationMinutes: z.number().int().min(5).max(240).multipleOf(5),
    bufferMinutes: z.number().int().min(0).max(120).multipleOf(5),
    locationType: z.literal("google_meet"),
    timeZone: ianaTimeZoneSchema,
    minimumNoticeMinutes: z.number().int().min(0).max(43_200),
    bookingWindowDays: z.number().int().min(1).max(365),
    maxBookingsPerDay: z.number().int().min(1).max(50),
    isActive: z.boolean(),
    questions: z.array(bookingQuestionSchema).max(10),
  })
  .strict();

export const availabilityIntervalSchema = z
  .object({
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  })
  .strict()
  .refine((value) => value.startTime < value.endTime, { message: "End time must be after start time." });

export const availabilityRuleSchema = availabilityIntervalSchema
  .extend({ weekday: z.number().int().min(0).max(6) })
  .strict();

export const availabilityExceptionSchema = z
  .object({
    date: z.iso.date(),
    kind: z.enum(["blocked", "available"]),
    label: plainTextSchema(120).optional(),
    intervals: z.array(availabilityIntervalSchema).max(24),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.kind === "blocked" && value.intervals.length > 0) {
      context.addIssue({ code: "custom", message: "Blocked dates cannot have intervals.", path: ["intervals"] });
    }
  });

export const availabilityInputSchema = z
  .object({
    rules: z.array(availabilityRuleSchema).max(42),
    exceptions: z.array(availabilityExceptionSchema).max(365),
  })
  .strict();

export const bookingAnswerSchema = z
  .object({
    questionPublicId: opaquePublicIdSchema,
    value: plainTextSchema(2_000),
  })
  .strict();

export const createBookingSchema = z
  .object({
    eventSlug: publicSlugSchema,
    startAt: utcInstantSchema,
    guestName: plainTextSchema(120).min(1),
    guestEmail: z.email().max(254).transform((value) => value.trim().toLowerCase()),
    answers: z.array(bookingAnswerSchema).max(10),
    website: z.literal(""),
  })
  .strict()
  .superRefine((value, context) => {
    const answerSize = value.answers.reduce((total, answer) => total + answer.value.length, 0);

    if (answerSize > 8_000) {
      context.addIssue({ code: "custom", message: "Answers exceed the total length limit.", path: ["answers"] });
    }
  });

export const availabilityQuerySchema = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    timeZone: ianaTimeZoneSchema,
  })
  .strict()
  .superRefine((value, context) => {
    const fromDate = new Date(value.from + "T00:00:00Z");
    const toDate = new Date(value.to + "T00:00:00Z");
    const diffMs = toDate.getTime() - fromDate.getTime();
    const diffDays = diffMs / (1000 * 60 * 60 * 24);

    if (diffDays < 1) {
      context.addIssue({ code: "custom", message: "Date range must be at least 1 day.", path: ["to"] });
    }
    if (diffDays > 14) {
      context.addIssue({ code: "custom", message: "Date range cannot exceed 14 days.", path: ["to"] });
    }
    if (fromDate > toDate) {
      context.addIssue({ code: "custom", message: "Start date must be before end date.", path: ["to"] });
    }
  });

export const eventTypeUpdateSchema = eventTypeInputSchema.partial();

export const apiErrorCodeSchema = z.enum([
  "INVALID_INPUT",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "SLOT_CONFLICT",
  "IDEMPOTENCY_MISMATCH",
  "SLOT_EXPIRED",
  "CALENDAR_REAUTH_REQUIRED",
  "RATE_LIMITED",
  "CALENDAR_UNAVAILABLE",
  "SERVICE_UNAVAILABLE",
]);

export const apiErrorSchema = z
  .object({
    error: z
      .object({
        code: apiErrorCodeSchema,
        message: z.string(),
        requestId: z.string(),
      })
      .strict(),
  })
  .strict();

export type EventTypeInput = z.infer<typeof eventTypeInputSchema>;
export type EventTypeUpdate = z.infer<typeof eventTypeUpdateSchema>;
export type AvailabilityInput = z.infer<typeof availabilityInputSchema>;
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;
export type CreateBookingInput = z.infer<typeof createBookingSchema>;
