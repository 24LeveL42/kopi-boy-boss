"use client";

import { DAY_LABEL, DAYS, type Day, type DayForm, type HoursForm } from "@/lib/hawker";
import { field, fieldStyle, soft, Switch } from "./ui";

/**
 * Per-day open and close times (24h, Singapore time), each day with a
 * "Closed" tick, plus one "unknown" tick for the whole week (a centre:
 * hours unknown; a stall: follow the centre). Stored by formToHours().
 */
export function HoursEditor({
  value,
  onChange,
  unknownLabel,
  disabled,
}: {
  value: HoursForm;
  onChange: (next: HoursForm) => void;
  unknownLabel: string;
  disabled?: boolean;
}) {
  function setDay(day: Day, patch: Partial<DayForm>) {
    onChange({ ...value, days: { ...value.days, [day]: { ...value.days[day], ...patch } } });
  }

  function copyMondayToAll() {
    const mon = value.days.mon;
    onChange({ ...value, days: Object.fromEntries(DAYS.map((d) => [d, { ...mon }])) as Record<Day, DayForm> });
  }

  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">Opening hours</legend>
      <Switch checked={value.unknown} onChange={(on) => onChange({ ...value, unknown: on })} label={unknownLabel} disabled={disabled} />
      {!value.unknown && (
        <>
          <p className="text-xs" style={soft}>
            24-hour times. If it closes after midnight, put the close time earlier than the open time (e.g. 18:00 to 02:00).
          </p>
          <div className="space-y-2">
            {DAYS.map((d) => {
              const day = value.days[d];
              return (
                <div key={d} className="grid grid-cols-[5.5rem_1fr_1fr] items-center gap-2 sm:grid-cols-[7rem_8rem_8rem_auto]">
                  <span className="text-sm">{DAY_LABEL[d]}</span>
                  <input
                    type="time"
                    aria-label={`${DAY_LABEL[d]} opens`}
                    value={day.open}
                    disabled={day.closed}
                    onChange={(e) => setDay(d, { open: e.target.value })}
                    className={field}
                    style={fieldStyle}
                  />
                  <input
                    type="time"
                    aria-label={`${DAY_LABEL[d]} closes`}
                    value={day.close}
                    disabled={day.closed}
                    onChange={(e) => setDay(d, { close: e.target.value })}
                    className={field}
                    style={fieldStyle}
                  />
                  <div className="col-start-2 sm:col-start-auto">
                    <Switch checked={day.closed} onChange={(on) => setDay(d, { closed: on })} label="Closed" />
                  </div>
                </div>
              );
            })}
          </div>
          <button type="button" onClick={copyMondayToAll} className="text-sm underline" style={{ color: "var(--oc-accent)" }}>
            Copy Monday to every day
          </button>
        </>
      )}
    </fieldset>
  );
}
