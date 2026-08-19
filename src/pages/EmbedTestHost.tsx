import { useState } from "react";

const SAMPLE_SLUGS = ["demo", "intro-call", "consultation", "quick-chat"];

export function EmbedTestHost() {
  const [slug, setSlug] = useState("demo");
  const [theme, setTheme] = useState<"light" | "dark">("light");

  const embedUrl = `/book/${slug}?embed=true`;
  const iframeBg = theme === "dark" ? "bg-slate-900" : "bg-slate-50";

  return (
    <section aria-labelledby="embed-test-title" className="space-y-6">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.16em] text-spruce">Developer tools</p>
        <h1 id="embed-test-title" className="mt-2 text-3xl font-semibold tracking-tight text-ink">
          Embed test host
        </h1>
        <p className="mt-3 max-w-2xl text-slate-600">
          Test the Meetflow embed scheduler on this page. This simulates how your website would embed the booking widget.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-panel">
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <label htmlFor="embed-slug" className="block text-sm font-medium text-ink">Event slug</label>
            <input
              id="embed-slug"
              list="slug-options"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-1 focus:ring-spruce"
            />
            <datalist id="slug-options">
              {SAMPLE_SLUGS.map((s) => <option key={s} value={s} />)}
            </datalist>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="embed-theme" className="block text-sm font-medium text-ink">Background</label>
            <select
              id="embed-theme"
              value={theme}
              onChange={(e) => setTheme(e.target.value as "light" | "dark")}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-1 focus:ring-spruce"
            >
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </div>
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 font-mono">
            {embedUrl}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-panel">
        <div className={`rounded-xl ${iframeBg} p-4 min-h-[600px] flex items-start justify-center`}>
          <iframe
            key={`${slug}-${theme}`}
            src={embedUrl}
            title={`Booking embed: ${slug}`}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white"
            style={{ minHeight: 580 }}
            sandbox="allow-scripts allow-same-origin allow-popups"
          />
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-panel">
        <h2 className="text-lg font-semibold text-ink">Embed script</h2>
        <p className="mt-2 text-sm text-slate-600">
          Add this snippet to your website to embed the booking widget:
        </p>
        <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-900 p-4 text-sm text-slate-100">
          <code>{`<script src="${window.location.origin}/embed.js" data-event="${slug}" data-theme="${theme}"></script>`}</code>
        </pre>
      </div>
    </section>
  );
}
