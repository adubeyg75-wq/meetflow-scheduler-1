import { useMemo, useState } from "react";
import { DateTime } from "luxon";

interface SimpleCalendarProps {
  timeZone: string;
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
  minDate?: string;
  maxDate?: string;
  availableDates?: Set<string>;
  disabled?: boolean;
}

export function SimpleCalendar({
  timeZone,
  selectedDate,
  onSelectDate,
  minDate,
  maxDate,
  availableDates,
  disabled,
}: SimpleCalendarProps) {
  const today = DateTime.now().setZone(timeZone).startOf("day");
  const [viewMonth, setViewMonth] = useState(() => today.startOf("month"));

  const minDt = minDate ? DateTime.fromISO(minDate, { zone: timeZone }) : null;
  const maxDt = maxDate ? DateTime.fromISO(maxDate, { zone: timeZone }) : null;

  const days = useMemo(() => {
    const startOfMonth = viewMonth.startOf("month");
    const endOfMonth = viewMonth.endOf("month");
    const startPad = (startOfMonth.weekday % 7);
    const cells: Array<{ date: DateTime; isoDate: string; inMonth: boolean; selectable: boolean }> = [];

    for (let i = startPad; i > 0; i--) {
      const d = startOfMonth.minus({ days: i });
      const iso = d.toISODate()!;
      cells.push({ date: d, isoDate: iso, inMonth: false, selectable: false });
    }

    let cursor = startOfMonth;
    while (cursor <= endOfMonth) {
      const iso = cursor.toISODate()!;
      let selectable = cursor >= today;
      if (minDt && cursor < minDt) selectable = false;
      if (maxDt && cursor > maxDt) selectable = false;
      if (availableDates && !availableDates.has(iso)) selectable = false;
      cells.push({ date: cursor, isoDate: iso, inMonth: true, selectable });
      cursor = cursor.plus({ days: 1 });
    }

    const remaining = 42 - cells.length;
    for (let i = 1; i <= remaining; i++) {
      const d = endOfMonth.plus({ days: i });
      const iso = d.toISODate()!;
      cells.push({ date: d, isoDate: iso, inMonth: false, selectable: false });
    }

    return cells;
  }, [viewMonth, today.toISODate(), minDt?.toISODate(), maxDt?.toISODate(), availableDates]);

  const weekdayLabels = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

  return (
    <div className="select-none" role="group" aria-label="Calendar date picker">
      <div className="flex items-center justify-between mb-3">
        <button
          type="button"
          onClick={() => setViewMonth((m) => m.minus({ months: 1 }))}
          disabled={disabled || viewMonth <= today.startOf("month")}
          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label="Previous month"
        >
          <svg className="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M10 12L6 8L10 4" />
          </svg>
        </button>
        <span className="text-sm font-semibold text-ink">
          {viewMonth.toFormat("MMMM yyyy")}
        </span>
        <button
          type="button"
          onClick={() => setViewMonth((m) => m.plus({ months: 1 }))}
          disabled={disabled}
          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce disabled:opacity-30 disabled:cursor-not-allowed"
          aria-label="Next month"
        >
          <svg className="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 12L10 8L6 4" />
          </svg>
        </button>
      </div>

      <div className="grid grid-cols-7 gap-0.5" role="row">
        {weekdayLabels.map((label) => (
          <div key={label} className="py-1 text-center text-xs font-medium text-slate-400" role="columnheader">
            {label}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-0.5">
        {days.map((cell) => {
          const isSelected = cell.isoDate === selectedDate;
          const isToday = cell.isoDate === today.toISODate();

          return (
            <button
              key={cell.isoDate}
              type="button"
              disabled={!cell.selectable || disabled}
              onClick={() => onSelectDate(cell.isoDate)}
              aria-label={cell.date.toFormat("EEEE, MMMM d, yyyy")}
              aria-pressed={isSelected}
              className={[
                "relative h-9 w-full rounded-lg text-sm font-medium transition-colors",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-spruce",
                !cell.inMonth && "invisible",
                cell.inMonth && !cell.selectable && "text-slate-300 cursor-not-allowed",
                cell.inMonth && cell.selectable && !isSelected && "text-ink hover:bg-slate-100 cursor-pointer",
                isSelected && "bg-spruce text-white cursor-pointer ring-2 ring-spruce ring-offset-2",
                isToday && !isSelected && "ring-1 ring-spruce/30",
              ].filter(Boolean).join(" ")}
            >
              {cell.date.day}
            </button>
          );
        })}
      </div>
    </div>
  );
}
