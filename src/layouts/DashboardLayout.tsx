import { NavLink, Outlet } from "react-router-dom";
import { ToastProvider } from "../components/Toast";

const navigation = [
  { to: "/dashboard", label: "Overview", end: true },
  { to: "/dashboard/event-types/new", label: "Event types", end: false },
  { to: "/dashboard/bookings", label: "Bookings", end: false },
  { to: "/dashboard/settings/calendar", label: "Calendar", end: false },
];

export function DashboardLayout() {
  return (
    <ToastProvider>
      <div className="min-h-screen bg-mist text-ink">
        <a className="skip-link" href="#dashboard-content">
          Skip to content
        </a>
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
            <NavLink
              to="/dashboard"
              className="text-lg font-bold tracking-tight text-spruce focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce"
            >
              meetflow
            </NavLink>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600">Host workspace</span>
          </div>
        </header>
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:px-8">
          <nav aria-label="Dashboard" className="flex gap-2 overflow-x-auto lg:flex-col">
            {navigation.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce ${
                    isActive ? "bg-spruce text-white" : "text-slate-600 hover:bg-white hover:text-ink"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <main id="dashboard-content" tabIndex={-1}>
            <Outlet />
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
