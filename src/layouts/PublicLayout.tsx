import { Outlet } from "react-router-dom";

export function PublicLayout() {
  return (
    <div className="min-h-screen bg-mist text-ink">
      <a className="skip-link" href="#public-content">
        Skip to booking details
      </a>
      <main id="public-content" tabIndex={-1} className="flex min-h-screen items-center justify-center px-4 py-10 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
