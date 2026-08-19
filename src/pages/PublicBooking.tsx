import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { DateTime } from "luxon";
import { SimpleCalendar } from "../components/SimpleCalendar";
import { BookingSkeleton } from "../components/Skeleton";

interface PublicEventType {
  slug: string;
  title: string;
  description: string;
  durationMinutes: number;
  locationType: string;
  timeZone: string;
  hostName: string;
  questions: Array<{ publicId: string; label: string; type: string; required: boolean; position: number }>;
}

interface SlotRange {
  startAt: string;
  endAt: string;
}

interface BookingForm {
  guestName: string;
  guestEmail: string;
  answers: Record<string, string>;
  website: string;
}

type BookingStep = "select-date" | "select-slot" | "fill-form";

export function PublicBooking() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const isEmbed = searchParams.get("embed") === "true";

  const [eventType, setEventType] = useState<PublicEventType | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [slots, setSlots] = useState<SlotRange[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<SlotRange | null>(null);

  const [step, setStep] = useState<BookingStep>("select-date");
  const [form, setForm] = useState<BookingForm>({
    guestName: "",
    guestEmail: "",
    answers: {},
    website: "",
  });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<{ bookingId: string; meetUrl: string | null; startAt: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(`/api/event-types-public/${slug}`);
        if (!res.ok) {
          const body = await res.json() as { error?: { message?: string } };
          throw new Error(body?.error?.message ?? "Event type not found.");
        }
        const data = (await res.json()) as PublicEventType;
        if (!cancelled) {
          setEventType(data);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setFetchError(err instanceof Error ? err.message : "Failed to load event.");
          setLoading(false);
        }
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [slug]);

  const visitorTimeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);

  const minDate = useMemo(() => {
    return DateTime.now().setZone(visitorTimeZone).plus({ days: 1 }).toISODate()!;
  }, [visitorTimeZone]);

  const maxDate = useMemo(() => {
    if (!eventType) return undefined;
    return DateTime.now().setZone(visitorTimeZone).plus({ days: 60 }).toISODate()!;
  }, [eventType, visitorTimeZone]);

  const fetchSlots = useCallback(async (date: string) => {
    setLoadingSlots(true);
    setSlots([]);
    try {
      const from = date;
      const to = DateTime.fromISO(date, { zone: visitorTimeZone }).plus({ days: 1 }).toISODate()!;
      const params = new URLSearchParams({ from, to, timeZone: visitorTimeZone });
      const res = await fetch(`/api/availability/${slug}?${params.toString()}`);
      if (!res.ok) {
        throw new Error("Failed to load available times.");
      }
      const data = (await res.json()) as { slots: SlotRange[] };
      setSlots(data.slots);
    } catch {
      setSlots([]);
    } finally {
      setLoadingSlots(false);
    }
  }, [slug, visitorTimeZone]);

  const handleSelectDate = useCallback((date: string) => {
    setSelectedDate(date);
    setSelectedSlot(null);
    setStep("select-slot");
    void fetchSlots(date);
  }, [fetchSlots]);

  const handleSelectSlot = useCallback((slot: SlotRange) => {
    setSelectedSlot(slot);
    setStep("fill-form");
  }, []);

  const validateForm = useCallback((): boolean => {
    if (!eventType) return false;
    const errors: Record<string, string> = {};
    if (!form.guestName.trim()) errors["guestName"] = "Name is required.";
    if (!form.guestEmail.trim()) errors["guestEmail"] = "Email is required.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.guestEmail.trim())) errors["guestEmail"] = "Enter a valid email.";
    for (const q of eventType.questions) {
      if (q.required && !form.answers[q.publicId]?.trim()) {
        errors[q.publicId] = `${q.label} is required.`;
      }
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  }, [eventType, form]);

  const handleSubmit = useCallback(async () => {
    if (!selectedSlot || !eventType || !validateForm()) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const idempotencyKey = crypto.randomUUID();
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventSlug: eventType.slug,
          startAt: selectedSlot.startAt,
          guestName: form.guestName.trim(),
          guestEmail: form.guestEmail.trim().toLowerCase(),
          answers: Object.entries(form.answers).map(([questionPublicId, value]) => ({
            questionPublicId,
            value: value.trim(),
          })),
          website: form.website,
          idempotencyKey,
        }),
      });
      const body = await res.json() as {
        status?: string;
        bookingId?: string;
        meetUrl?: string | null;
        startAt?: string;
        error?: { message?: string };
      };
      if (!res.ok || body.error) {
        throw new Error(body?.error?.message ?? "Booking failed. Please try again.");
      }
      if (body.status === "confirmed" && body.bookingId) {
        const confirmationHeader = res.headers.get("X-Booking-Confirmation");
        if (confirmationHeader) {
          sessionStorage.setItem(`booking-confirmation-${body.bookingId}`, confirmationHeader);
        }
        setSubmitSuccess({
          bookingId: body.bookingId,
          meetUrl: body.meetUrl ?? null,
          startAt: body.startAt ?? selectedSlot.startAt,
        });
      } else {
        setSubmitError("Your booking is being processed. You will receive a confirmation shortly.");
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "An unexpected error occurred.");
    } finally {
      setSubmitting(false);
    }
  }, [selectedSlot, eventType, form, validateForm]);

  useEffect(() => {
    if (isEmbed && window.parent !== window) {
      const observer = new MutationObserver(() => {
        window.parent.postMessage({ type: "meetflow:resize", height: document.body.scrollHeight }, "*");
      });
      observer.observe(document.body, { childList: true, subtree: true, attributes: true });
      window.parent.postMessage({ type: "meetflow:resize", height: document.body.scrollHeight }, "*");
      return () => observer.disconnect();
    }
    return undefined;
  }, [isEmbed, step, submitSuccess, loading]);

  const inputBase = "w-full rounded-lg border px-3 py-2.5 text-sm text-ink placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-spruce focus:border-spruce transition-colors";
  const inputNormal = `${inputBase} border-slate-300`;
  const inputError = `${inputBase} border-red-400 focus:ring-red-500 focus:border-red-500`;

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-panel sm:p-10">
        <BookingSkeleton variant="calendar" />
      </div>
    );
  }

  if (fetchError || !eventType) {
    return (
      <div className="mx-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-panel sm:p-10">
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-spruce">Meetflow scheduling</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink">Event not found</h1>
        <p className="mt-4 text-base leading-7 text-slate-600">
          {fetchError ?? "This event type does not exist or is not accepting bookings."}
        </p>
      </div>
    );
  }

  if (submitSuccess) {
    const startDt = DateTime.fromISO(submitSuccess.startAt, { zone: eventType.timeZone });
    return (
      <div className="mx-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-panel sm:p-10">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-green-50">
            <svg className="h-7 w-7 text-green-600" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
            </svg>
          </div>
          <p className="mt-4 text-sm font-semibold uppercase tracking-[0.16em] text-spruce">Booking confirmed</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
            {eventType.title}
          </h1>
          <p className="mt-2 text-base text-slate-600">
            {startDt.toFormat("EEEE, MMMM d, yyyy")}
            <br />
            {startDt.toFormat("h:mm a")} – {startDt.plus({ minutes: eventType.durationMinutes }).toFormat("h:mm a z")}
          </p>
          {submitSuccess.meetUrl && (
            <a
              href={submitSuccess.meetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-6 inline-flex items-center gap-2 rounded-lg bg-spruce px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-spruce/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" />
              </svg>
              Join Google Meet
            </a>
          )}
          <p className="mt-4 text-xs text-slate-400">
            A confirmation has been sent to {form.guestEmail}.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-panel sm:p-10">
      <p className="text-sm font-semibold uppercase tracking-[0.16em] text-spruce">Meetflow scheduling</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
        {eventType.title}
      </h1>
      <p className="mt-2 text-sm text-slate-500">
        {eventType.hostName} &middot; {eventType.durationMinutes} min
      </p>
      {eventType.description && (
        <p className="mt-3 text-base leading-7 text-slate-600">{eventType.description}</p>
      )}

      <div className="mt-8 border-t border-slate-200 pt-8">
        {step === "select-date" && (
          <div>
            <h2 className="text-lg font-semibold text-ink mb-4">Select a date</h2>
            <SimpleCalendar
              timeZone={eventType.timeZone}
              selectedDate={null}
              onSelectDate={handleSelectDate}
              minDate={minDate}
              maxDate={maxDate ?? ""}
              disabled={loadingSlots}
            />
          </div>
        )}

        {step === "select-slot" && (
          <div>
            <div className="flex items-center gap-3 mb-4">
              <button
                type="button"
                onClick={() => { setStep("select-date"); setSelectedDate(null); setSlots([]); }}
                className="text-sm font-medium text-spruce hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce"
              >
                &larr; Change date
              </button>
              <h2 className="text-lg font-semibold text-ink">
                {selectedDate ? DateTime.fromISO(selectedDate, { zone: eventType.timeZone }).toFormat("EEEE, MMMM d") : "Select a time"}
              </h2>
            </div>
            {loadingSlots ? (
              <BookingSkeleton variant="slots" />
            ) : slots.length === 0 ? (
              <p className="text-sm text-slate-600" role="status">No available times on this date. Please select another date.</p>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {slots.map((slot) => {
                  const dt = DateTime.fromISO(slot.startAt, { zone: eventType.timeZone });
                  return (
                    <button
                      key={slot.startAt}
                      type="button"
                      onClick={() => handleSelectSlot(slot)}
                      className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-medium text-ink transition-colors hover:border-spruce hover:bg-spruce/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce"
                    >
                      {dt.toFormat("h:mm a")}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {step === "fill-form" && selectedSlot && (
          <div>
            <div className="flex items-center gap-3 mb-6">
              <button
                type="button"
                onClick={() => { setStep("select-slot"); setSelectedSlot(null); }}
                className="text-sm font-medium text-spruce hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce"
              >
                &larr; Change time
              </button>
              <div className="rounded-lg bg-spruce/10 px-3 py-1.5 text-sm font-medium text-spruce">
                {DateTime.fromISO(selectedSlot.startAt, { zone: eventType.timeZone }).toFormat("h:mm a")}
              </div>
            </div>

            <form
              onSubmit={(e) => { e.preventDefault(); void handleSubmit(); }}
              className="space-y-5"
              noValidate
            >
              <div className="space-y-1.5">
                <label htmlFor="guestName" className="block text-sm font-medium text-ink">
                  Your name <span className="text-red-500" aria-hidden="true">*</span>
                </label>
                <input
                  id="guestName"
                  type="text"
                  value={form.guestName}
                  onChange={(e) => setForm((f) => ({ ...f, guestName: e.target.value }))}
                  className={formErrors["guestName"] ? inputError : inputNormal}
                  placeholder="Jane Smith"
                  required
                  aria-required="true"
                  aria-invalid={!!formErrors["guestName"]}
                  aria-describedby={formErrors["guestName"] ? "guestName-error" : undefined}
                />
                {formErrors["guestName"] && (
                  <p id="guestName-error" className="text-xs text-red-600" role="alert">{formErrors["guestName"]}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="guestEmail" className="block text-sm font-medium text-ink">
                  Email <span className="text-red-500" aria-hidden="true">*</span>
                </label>
                <input
                  id="guestEmail"
                  type="email"
                  value={form.guestEmail}
                  onChange={(e) => setForm((f) => ({ ...f, guestEmail: e.target.value }))}
                  className={formErrors["guestEmail"] ? inputError : inputNormal}
                  placeholder="jane@example.com"
                  required
                  aria-required="true"
                  aria-invalid={!!formErrors["guestEmail"]}
                  aria-describedby={formErrors["guestEmail"] ? "guestEmail-error" : undefined}
                />
                {formErrors["guestEmail"] && (
                  <p id="guestEmail-error" className="text-xs text-red-600" role="alert">{formErrors["guestEmail"]}</p>
                )}
              </div>

              <input
                type="text"
                name="website"
                value={form.website}
                onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))}
                className="hidden"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
              />

              {eventType.questions.map((q) => (
                <div key={q.publicId} className="space-y-1.5">
                  <label htmlFor={`q-${q.publicId}`} className="block text-sm font-medium text-ink">
                    {q.label} {q.required && <span className="text-red-500" aria-hidden="true">*</span>}
                  </label>
                  {q.type === "textarea" ? (
                    <textarea
                      id={`q-${q.publicId}`}
                      rows={3}
                      value={form.answers[q.publicId] ?? ""}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, answers: { ...f.answers, [q.publicId]: e.target.value } }))
                      }
                      className={formErrors[q.publicId] ? inputError : inputNormal}
                      aria-required={q.required || undefined}
                      aria-invalid={!!formErrors[q.publicId]}
                      aria-describedby={formErrors[q.publicId] ? `q-${q.publicId}-error` : undefined}
                    />
                  ) : (
                    <input
                      id={`q-${q.publicId}`}
                      type="text"
                      value={form.answers[q.publicId] ?? ""}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, answers: { ...f.answers, [q.publicId]: e.target.value } }))
                      }
                      className={formErrors[q.publicId] ? inputError : inputNormal}
                      aria-required={q.required || undefined}
                      aria-invalid={!!formErrors[q.publicId]}
                      aria-describedby={formErrors[q.publicId] ? `q-${q.publicId}-error` : undefined}
                    />
                  )}
                  {formErrors[q.publicId] && (
                    <p id={`q-${q.publicId}-error`} className="text-xs text-red-600" role="alert">{formErrors[q.publicId]}</p>
                  )}
                </div>
              ))}

              {submitError && (
                <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                  {submitError}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-spruce px-5 py-3 text-sm font-medium text-white transition-colors hover:bg-spruce/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? "Confirming..." : "Confirm booking"}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
