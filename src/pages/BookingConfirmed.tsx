import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { DateTime } from "luxon";

interface BookingConfirmationData {
  bookingId: string;
  meetUrl: string | null;
  startAt: string;
  endAt: string;
  guestName: string;
  guestEmail: string;
  eventTitle: string;
  hostTimeZone: string;
}

export function BookingConfirmed() {
  const { slug, bookingPublicId } = useParams<{ slug: string; bookingPublicId: string }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<BookingConfirmationData | null>(null);

  useEffect(() => {
    if (!bookingPublicId) {
      setError("Invalid booking reference.");
      setLoading(false);
      return;
    }
    const stored = sessionStorage.getItem(`booking-confirmation-${bookingPublicId}`);
    if (!stored) {
      setError("Booking confirmation is not available. Please check your email.");
      setLoading(false);
      return;
    }

    async function load() {
      try {
        const res = await fetch(`/api/bookings/${bookingPublicId}/confirmation`, {
          headers: { "X-Booking-Confirmation": stored! },
        });
        if (!res.ok) {
          throw new Error("Unable to load booking details.");
        }
        const body = (await res.json()) as BookingConfirmationData;
        setData(body);
        setLoading(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load booking details.");
        setLoading(false);
      }
    }
    void load();
  }, [bookingPublicId]);

  const formattedDate = useMemo(() => {
    if (!data) return "";
    const startDt = DateTime.fromISO(data.startAt, { zone: data.hostTimeZone });
    return startDt.toFormat("EEEE, MMMM d, yyyy");
  }, [data]);

  const formattedTime = useMemo(() => {
    if (!data) return "";
    const startDt = DateTime.fromISO(data.startAt, { zone: data.hostTimeZone });
    const endDt = DateTime.fromISO(data.endAt, { zone: data.hostTimeZone });
    return `${startDt.toFormat("h:mm a")} – ${endDt.toFormat("h:mm a z")}`;
  }, [data]);

  const handleAddToCalendar = () => {
    if (!data) return;
    const startDt = DateTime.fromISO(data.startAt);
    const endDt = DateTime.fromISO(data.endAt);
    const formatIcs = (dt: DateTime) => dt.toFormat("yyyyMMdd'T'HHmmss'Z'");
    const icsContent = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Meetflow//Booking//EN",
      "BEGIN:VEVENT",
      `DTSTART:${formatIcs(startDt)}`,
      `DTEND:${formatIcs(endDt)}`,
      `SUMMARY:${data.eventTitle ?? "Meeting"}`,
      `DESCRIPTION:${data.meetUrl ?? ""}`,
      `ORGANIZER;CN=${slug}:mailto:noreply@meetflow.app`,
      `ATTENDEE;CN=${data.guestName}:mailto:${data.guestEmail}`,
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `booking-${data.bookingId}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-panel sm:p-10" aria-busy="true">
        <div className="space-y-4 animate-pulse">
          <div className="h-14 w-14 mx-auto rounded-full bg-slate-200" />
          <div className="h-6 w-48 mx-auto rounded bg-slate-200" />
          <div className="h-10 w-64 mx-auto rounded bg-slate-200" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-panel sm:p-10 text-center">
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-spruce">Booking</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-ink">Something went wrong</h1>
        <p className="mt-4 text-base text-slate-600">{error ?? "Booking details are unavailable."}</p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-panel sm:p-10">
      <div className="flex flex-col items-center text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-green-50">
          <svg className="h-7 w-7 text-green-600" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
          </svg>
        </div>
        <p className="mt-4 text-sm font-semibold uppercase tracking-[0.16em] text-spruce">You're confirmed</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
          {data.eventTitle ?? "Meeting"}
        </h1>
        <p className="mt-2 text-base text-slate-600">{formattedDate}</p>
        <p className="text-sm text-slate-500">{formattedTime}</p>

        <p className="mt-4 text-sm text-slate-600">
          with <span className="font-medium text-ink">{slug}</span> &middot; Guest: {data.guestName}
        </p>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          {data.meetUrl && (
            <a
              href={data.meetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-spruce px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-spruce/90"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 10.5l4.72-4.72a.75.75 0 011.28.53v11.38a.75.75 0 01-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 002.25-2.25v-9a2.25 2.25 0 00-2.25-2.25h-9A2.25 2.25 0 002.25 7.5v9a2.25 2.25 0 002.25 2.25z" />
              </svg>
              Join Google Meet
            </a>
          )}
          <button
            type="button"
            onClick={handleAddToCalendar}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" />
            </svg>
            Add to calendar
          </button>
        </div>

        <p className="mt-6 text-xs text-slate-400">
          Booking reference: {data.bookingId}
        </p>
      </div>
    </div>
  );
}
