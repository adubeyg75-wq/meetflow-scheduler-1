import { createBrowserRouter, Navigate } from "react-router-dom";
import { DashboardLayout } from "../layouts/DashboardLayout";
import { PublicLayout } from "../layouts/PublicLayout";
import { EventTypesPage } from "../pages/EventTypes";
import { PublicBooking } from "../pages/PublicBooking";
import { BookingConfirmed } from "../pages/BookingConfirmed";
import { EmbedTestHost } from "../pages/EmbedTestHost";

export const router = createBrowserRouter([
  {
    element: <PublicLayout />,
    children: [
      {
        path: "/",
        element: <Navigate to="/book/demo" replace />,
      },
      {
        path: "/book/:slug",
        element: <PublicBooking />,
      },
      {
        path: "/book/:slug/confirmed/:bookingPublicId",
        element: <BookingConfirmed />,
      },
    ],
  },
  {
    path: "/dashboard",
    element: <DashboardLayout />,
    children: [
      {
        index: true,
        element: <EventTypesPage />,
      },
      {
        path: "event-types/new",
        element: <EventTypesPage />,
      },
      {
        path: "event-types/:id",
        element: <EventTypesPage />,
      },
      {
        path: "embed-test",
        element: <EmbedTestHost />,
      },
      {
        path: "bookings",
        element: (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-panel">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Bookings</h1>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              Bookings management will be implemented in Phase 5.
            </p>
          </section>
        ),
      },
      {
        path: "settings/calendar",
        element: (
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-panel">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Calendar connection</h1>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              Google Calendar connection will be implemented in Phase 5.
            </p>
          </section>
        ),
      },
    ],
  },
  {
    path: "*",
    element: <Navigate to="/" replace />,
  },
]);
