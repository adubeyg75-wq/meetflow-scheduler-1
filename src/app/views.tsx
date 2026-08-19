import { useParams } from "react-router-dom";

export function DashboardPlaceholder() {
  return (
    <section aria-labelledby="dashboard-title" className="space-y-6">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-spruce">Workspace</p>
        <h1 id="dashboard-title" className="mt-2 text-3xl font-semibold tracking-tight text-ink">
          Your scheduling workspace
        </h1>
        <p className="mt-3 max-w-2xl text-slate-600">
          Authentication, event management, and booking data are connected in later phases.
        </p>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-panel">
        <h2 className="text-lg font-semibold text-ink">No event types yet</h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          The Phase 2 shell is ready. Event type creation is implemented in Phase 4.
        </p>
      </div>
    </section>
  );
}

export function EventTypePlaceholder({ title }: { title: string }) {
  return (
    <section aria-labelledby="placeholder-title" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-panel">
      <h1 id="placeholder-title" className="text-2xl font-semibold tracking-tight text-ink">
        {title}
      </h1>
      <p className="mt-3 text-sm leading-6 text-slate-600">
        This route is scaffolded without product behavior. It will be implemented in the scheduled feature phase.
      </p>
    </section>
  );
}

export function PublicBookingPlaceholder() {
  const { slug } = useParams();

  return (
    <section aria-labelledby="booking-title" className="mx-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-panel sm:p-10">
      <p className="text-sm font-semibold uppercase tracking-[0.16em] text-spruce">Meetflow scheduling</p>
      <h1 id="booking-title" className="mt-3 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
        Booking page scaffold
      </h1>
      <p className="mt-4 text-base leading-7 text-slate-600">
        Public event <code className="rounded bg-mist px-1.5 py-0.5 text-sm text-ink">{slug ?? "demo"}</code> will load only safe event data and server-calculated slots in Phase 6.
      </p>
    </section>
  );
}
