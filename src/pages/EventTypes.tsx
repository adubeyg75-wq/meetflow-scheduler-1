import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

interface EventTypeSummary {
  id: string;
  slug: string;
  title: string;
  durationMinutes: number;
  timeZone: string;
  isActive: boolean;
  updatedAt: string;
}

export function EventTypesPage() {
  const [eventTypes, setEventTypes] = useState<EventTypeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function fetchEventTypes() {
      try {
        const response = await fetch("/api/event-types?include=inactive");
        if (!response.ok) {
          throw new Error("Failed to load event types.");
        }
        const data = (await response.json()) as { items: EventTypeSummary[] };
        if (!cancelled) {
          setEventTypes(data.items);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "An error occurred.");
          setLoading(false);
        }
      }
    }

    void fetchEventTypes();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section aria-labelledby="event-types-title" className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-spruce">Scheduling</p>
          <h1 id="event-types-title" className="mt-2 text-3xl font-semibold tracking-tight text-ink">
            Event types
          </h1>
          <p className="mt-3 max-w-2xl text-slate-600">
            Create and manage the meeting types guests can book.
          </p>
        </div>
        <Link
          to="/dashboard/event-types/new"
          className="rounded-lg bg-spruce px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-spruce/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce"
        >
          Create new
        </Link>
      </div>

      {loading && (
        <div className="space-y-3" aria-busy="true" aria-label="Loading event types">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-2xl border border-slate-200 bg-white" />
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
          {error}
        </div>
      )}

      {!loading && !error && eventTypes.length === 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-panel">
          <h2 className="text-lg font-semibold text-ink">No event types yet</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Create your first event type to start accepting bookings.
          </p>
        </div>
      )}

      {!loading && !error && eventTypes.length > 0 && (
        <ul className="space-y-3" role="list">
          {eventTypes.map((et) => (
            <li key={et.id}>
              <Link
                to={`/dashboard/event-types/${et.id}`}
                className="block rounded-2xl border border-slate-200 bg-white p-5 shadow-panel transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce"
              >
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-semibold text-ink">{et.title}</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      {et.durationMinutes} min &middot; {et.timeZone}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      et.isActive
                        ? "bg-green-50 text-green-700"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {et.isActive ? "Active" : "Inactive"}
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  /{et.slug}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
