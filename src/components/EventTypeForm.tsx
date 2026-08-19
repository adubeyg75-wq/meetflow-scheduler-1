import { useForm, useFieldArray, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { eventTypeInputSchema, type EventTypeInput } from "../shared/schema";

const COMMON_TIMEZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Toronto",
  "America/Vancouver",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Moscow",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Singapore",
  "Australia/Sydney",
  "Australia/Perth",
  "Pacific/Auckland",
  "Africa/Cairo",
  "Africa/Lagos",
  "America/Sao_Paulo",
  "America/Mexico_City",
] as const;

const DURATION_OPTIONS = [5, 10, 15, 20, 25, 30, 45, 60, 75, 90, 120, 150, 180, 240] as const;
const BUFFER_OPTIONS = [0, 5, 10, 15, 20, 25, 30, 45, 60] as const;

interface EventTypeFormProps {
  initialData?: Partial<EventTypeInput>;
  onSubmit: (data: EventTypeInput) => void | Promise<void>;
  onCancel: () => void;
  isSubmitting: boolean;
  submitLabel: string;
}

export function EventTypeForm({ initialData, onSubmit, onCancel, isSubmitting, submitLabel }: EventTypeFormProps) {
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<EventTypeInput>({
    resolver: zodResolver(eventTypeInputSchema),
    defaultValues: {
      title: initialData?.title ?? "",
      description: initialData?.description ?? "",
      slug: initialData?.slug ?? "",
      durationMinutes: initialData?.durationMinutes ?? 30,
      bufferMinutes: initialData?.bufferMinutes ?? 0,
      locationType: "google_meet",
      timeZone: initialData?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      minimumNoticeMinutes: initialData?.minimumNoticeMinutes ?? 120,
      bookingWindowDays: initialData?.bookingWindowDays ?? 60,
      maxBookingsPerDay: initialData?.maxBookingsPerDay ?? 5,
      isActive: initialData?.isActive ?? false,
      questions: initialData?.questions ?? [],
    },
  });

  const {
    fields: questionFields,
    append: appendQuestion,
    remove: removeQuestion,
  } = useFieldArray({ control, name: "questions" });

  return (
    <form onSubmit={(e) => void handleSubmit(onSubmit)(e)} className="space-y-8" noValidate>
      <fieldset className="space-y-4">
        <legend className="text-lg font-semibold text-ink">Basic details</legend>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="title" className="block text-sm font-medium text-ink">
              Title <span className="text-red-500">*</span>
            </label>
            <input
              id="title"
              {...register("title")}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink placeholder:text-slate-400 focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
              placeholder="Introductory call"
              aria-invalid={!!errors.title}
              aria-describedby={errors.title ? "title-error" : undefined}
            />
            {errors.title && (
              <p id="title-error" className="text-xs text-red-600">{errors.title.message}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="slug" className="block text-sm font-medium text-ink">
              Slug <span className="text-red-500">*</span>
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-sm text-slate-400">/</span>
              <input
                id="slug"
                {...register("slug")}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink placeholder:text-slate-400 focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
                placeholder="intro-call"
                aria-invalid={!!errors.slug}
                aria-describedby={errors.slug ? "slug-error" : undefined}
              />
            </div>
            {errors.slug && (
              <p id="slug-error" className="text-xs text-red-600">{errors.slug.message}</p>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="description" className="block text-sm font-medium text-ink">
            Description
          </label>
          <textarea
            id="description"
            {...register("description")}
            rows={3}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink placeholder:text-slate-400 focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
            placeholder="A short description of this meeting type."
            aria-invalid={!!errors.description}
            aria-describedby={errors.description ? "description-error" : undefined}
          />
          {errors.description && (
            <p id="description-error" className="text-xs text-red-600">{errors.description.message}</p>
          )}
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-lg font-semibold text-ink">Scheduling settings</legend>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <label htmlFor="durationMinutes" className="block text-sm font-medium text-ink">
              Duration <span className="text-red-500">*</span>
            </label>
            <select
              id="durationMinutes"
              {...register("durationMinutes", { valueAsNumber: true })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
            >
              {DURATION_OPTIONS.map((d) => (
                <option key={d} value={d}>{d} min</option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="bufferMinutes" className="block text-sm font-medium text-ink">
              Buffer
            </label>
            <select
              id="bufferMinutes"
              {...register("bufferMinutes", { valueAsNumber: true })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
            >
              {BUFFER_OPTIONS.map((b) => (
                <option key={b} value={b}>{b} min</option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="minimumNoticeMinutes" className="block text-sm font-medium text-ink">
              Min notice
            </label>
            <select
              id="minimumNoticeMinutes"
              {...register("minimumNoticeMinutes", { valueAsNumber: true })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
            >
              <option value={0}>No minimum</option>
              <option value={30}>30 min</option>
              <option value={60}>1 hour</option>
              <option value={120}>2 hours</option>
              <option value={1440}>1 day</option>
              <option value={2880}>2 days</option>
              <option value={4320}>3 days</option>
              <option value={10080}>1 week</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="bookingWindowDays" className="block text-sm font-medium text-ink">
              Booking window
            </label>
            <select
              id="bookingWindowDays"
              {...register("bookingWindowDays", { valueAsNumber: true })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
            >
              {[7, 14, 30, 60, 90, 120, 180, 365].map((d) => (
                <option key={d} value={d}>{d} days</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="timeZone" className="block text-sm font-medium text-ink">
              Host timezone <span className="text-red-500">*</span>
            </label>
            <Controller
              control={control}
              name="timeZone"
              render={({ field }) => (
                <select
                  id="timeZone"
                  {...field}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
                >
                  {COMMON_TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>{tz}</option>
                  ))}
                </select>
              )}
            />
            {errors.timeZone && (
              <p className="text-xs text-red-600">{errors.timeZone.message}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="maxBookingsPerDay" className="block text-sm font-medium text-ink">
              Max bookings per day
            </label>
            <input
              id="maxBookingsPerDay"
              type="number"
              min={1}
              max={50}
              {...register("maxBookingsPerDay", { valueAsNumber: true })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Controller
            control={control}
            name="isActive"
            render={({ field }) => (
              <button
                type="button"
                role="switch"
                aria-checked={field.value}
                onClick={() => field.onChange(!field.value)}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce ${
                  field.value ? "bg-spruce" : "bg-slate-300"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition-transform ${
                    field.value ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            )}
          />
          <label className="text-sm font-medium text-ink" onClick={() => {}}>
            Active and bookable
          </label>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-lg font-semibold text-ink">Booking questions</legend>
        <p className="text-sm text-slate-600">Optional questions guests answer when booking.</p>

        {questionFields.map((field, index) => (
          <div key={field.id} className="flex items-start gap-3 rounded-lg border border-slate-200 p-4">
            <div className="flex-1 space-y-3">
              <input
                {...register(`questions.${index}.label`)}
                placeholder="Question label"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink placeholder:text-slate-400 focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
                aria-label={`Question ${index + 1} label`}
              />
              <div className="flex gap-3">
                <select
                  {...register(`questions.${index}.type`)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-2 focus:ring-spruce focus:ring-offset-0"
                  aria-label={`Question ${index + 1} type`}
                >
                  <option value="text">Short text</option>
                  <option value="textarea">Long text</option>
                </select>
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <input
                    type="checkbox"
                    {...register(`questions.${index}.required`)}
                    className="rounded border-slate-300 text-spruce focus:ring-spruce"
                  />
                  Required
                </label>
              </div>
              <input type="hidden" {...register(`questions.${index}.position`)} value={index} />
            </div>
            <button
              type="button"
              onClick={() => removeQuestion(index)}
              className="mt-1 text-sm text-red-500 hover:text-red-700"
              aria-label={`Remove question ${index + 1}`}
            >
              Remove
            </button>
          </div>
        ))}

        {questionFields.length < 10 && (
          <button
            type="button"
            onClick={() => appendQuestion({ label: "", type: "text", required: false, position: questionFields.length })}
            className="rounded-lg border border-dashed border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-600 transition-colors hover:border-spruce hover:text-spruce focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce"
          >
            Add question
          </button>
        )}
      </fieldset>

      <div className="flex items-center gap-3 border-t border-slate-200 pt-6">
        <button
          type="submit"
          disabled={isSubmitting}
          className="rounded-lg bg-spruce px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-spruce/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSubmitting ? "Saving..." : submitLabel}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
