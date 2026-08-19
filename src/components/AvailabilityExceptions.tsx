import { useState } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";

interface ExceptionEntry {
  id: string;
  date: string;
  kind: "blocked" | "available";
  label: string;
  intervals: Array<{ startTime: string; endTime: string }>;
}

interface AvailabilityExceptionsProps {
  exceptions: ExceptionEntry[];
  onChange: (exceptions: ExceptionEntry[]) => void;
  register: UseFormRegisterReturn;
}

function createEmptyException(): ExceptionEntry {
  return {
    id: crypto.randomUUID(),
    date: "",
    kind: "blocked",
    label: "",
    intervals: [],
  };
}

function createEmptyInterval() {
  return { startTime: "09:00", endTime: "17:00" };
}

export function AvailabilityExceptions({ exceptions, onChange }: AvailabilityExceptionsProps) {
  const [expanded, setExpanded] = useState<string | null>(null);

  function addException() {
    const newException = createEmptyException();
    onChange([...exceptions, newException]);
    setExpanded(newException.id);
  }

  function removeException(id: string) {
    onChange(exceptions.filter((e) => e.id !== id));
    if (expanded === id) setExpanded(null);
  }

  function updateException(id: string, updates: Partial<ExceptionEntry>) {
    onChange(
      exceptions.map((e) =>
        e.id === id ? { ...e, ...updates } : e,
      ),
    );
  }

  function addInterval(exceptionId: string) {
    const exc = exceptions.find((e) => e.id === exceptionId);
    if (!exc) return;
    onChange(
      exceptions.map((e) =>
        e.id === exceptionId
          ? { ...e, intervals: [...e.intervals, createEmptyInterval()] }
          : e,
      ),
    );
  }

  function updateInterval(exceptionId: string, intervalIndex: number, updates: Partial<{ startTime: string; endTime: string }>) {
    onChange(
      exceptions.map((e) => {
        if (e.id !== exceptionId) return e;
        const newIntervals = e.intervals.map((i, idx) =>
          idx === intervalIndex ? { ...i, ...updates } : i,
        );
        return { ...e, intervals: newIntervals };
      }),
    );
  }

  function removeInterval(exceptionId: string, intervalIndex: number) {
    onChange(
      exceptions.map((e) => {
        if (e.id !== exceptionId) return e;
        return { ...e, intervals: e.intervals.filter((_, idx) => idx !== intervalIndex) };
      }),
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-ink">Date exceptions</h3>
        <button
          type="button"
          onClick={addException}
          className="text-sm font-medium text-spruce hover:underline"
        >
          Add date
        </button>
      </div>

      {exceptions.length === 0 && (
        <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-sm text-slate-500">
          No date exceptions. Weekly availability rules apply to all dates.
        </p>
      )}

      {exceptions.map((exception) => (
        <div
          key={exception.id}
          className="rounded-lg border border-slate-200 bg-white"
        >
          <button
            type="button"
            onClick={() => setExpanded(expanded === exception.id ? null : exception.id)}
            className="flex w-full items-center justify-between gap-3 p-4 text-left"
            aria-expanded={expanded === exception.id}
          >
            <div className="min-w-0">
              <span className="text-sm font-medium text-ink">
                {exception.date || "Select date"}
              </span>
              <span className="ml-2 text-xs text-slate-500">
                {exception.kind === "blocked" ? "Blocked" : "Custom hours"}
                {exception.label ? ` — ${exception.label}` : ""}
              </span>
            </div>
            <svg
              className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
                expanded === exception.id ? "rotate-180" : ""
              }`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          {expanded === exception.id && (
            <div className="space-y-4 border-t border-slate-100 px-4 py-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-600">Date</label>
                  <input
                    type="date"
                    value={exception.date}
                    onChange={(e) => updateException(exception.id, { date: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-1 focus:ring-spruce"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-600">Type</label>
                  <select
                    value={exception.kind}
                    onChange={(e) => {
                      const kind = e.target.value as "blocked" | "available";
                      updateException(exception.id, {
                        kind,
                        intervals: kind === "blocked" ? [] : exception.intervals,
                      });
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-1 focus:ring-spruce"
                  >
                    <option value="blocked">Blocked (unavailable)</option>
                    <option value="available">Custom hours</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-600">Label</label>
                  <input
                    type="text"
                    value={exception.label}
                    onChange={(e) => updateException(exception.id, { label: e.target.value })}
                    placeholder="Holiday"
                    maxLength={120}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-ink placeholder:text-slate-400 focus:border-spruce focus:outline-none focus:ring-1 focus:ring-spruce"
                  />
                </div>
              </div>

              {exception.kind === "available" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-600">Available hours</span>
                    <button
                      type="button"
                      onClick={() => addInterval(exception.id)}
                      className="text-xs font-medium text-spruce hover:underline"
                    >
                      Add interval
                    </button>
                  </div>

                  {exception.intervals.length === 0 && (
                    <p className="text-xs text-slate-500">No intervals. The entire day is unavailable.</p>
                  )}

                  {exception.intervals.map((interval, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="time"
                        value={interval.startTime}
                        onChange={(e) => updateInterval(exception.id, idx, { startTime: e.target.value })}
                        step={300}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-1 focus:ring-spruce"
                      />
                      <span className="text-xs text-slate-400">to</span>
                      <input
                        type="time"
                        value={interval.endTime}
                        onChange={(e) => updateInterval(exception.id, idx, { endTime: e.target.value })}
                        step={300}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-ink focus:border-spruce focus:outline-none focus:ring-1 focus:ring-spruce"
                      />
                      <button
                        type="button"
                        onClick={() => removeInterval(exception.id, idx)}
                        className="text-xs text-red-500 hover:text-red-700"
                        aria-label={`Remove interval ${idx + 1}`}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => removeException(exception.id)}
                className="text-sm text-red-500 hover:text-red-700"
              >
                Remove this date
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
