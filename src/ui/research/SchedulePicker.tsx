// The scheduler's controls: on or off, the hour, the weekday, and what is next.
//
// Small on purpose. Everything that decides *whether* a run is due lives in
// `modules/research/schedule.ts` and is tested there; this reads a snapshot and
// writes three prefs. The one thing it owns is saying out loud that an
// unattended run cannot act on the user's library, because a switch that starts
// an AI process while nobody is watching should say what it does and does not.
//
// `onChange` on the `<select>`s, `onInput` nowhere: a select has no input
// event. See the note at the top of ProjectPicker.tsx.
import React from "react";
import type { FlowId, ResearchSnapshot } from "../../modules/research/types";
import { researchStrings } from "./researchStrings";

export interface SchedulePickerProps {
  schedule: ResearchSnapshot["schedule"];
  isZh: boolean;
  onChange: (patch: { enabled?: boolean; dailyHour?: number; weeklyDay?: number }) => void;
}

const HOURS = Array.from({ length: 24 }, (_unused, hour) => hour);

/** "08:00", on the user's own clock, in their own locale's digits. */
function hourLabel(hour: number, locale: string): string {
  const at = new Date();
  at.setHours(hour, 0, 0, 0);
  return at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

/** "Mon 08:00" -- the weekday carries "tomorrow" without claiming it. */
function whenLabel(at: number, locale: string): string {
  return new Date(at).toLocaleString(locale, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function SchedulePicker({ schedule, isZh, onChange }: SchedulePickerProps) {
  const strings = researchStrings(isZh);
  const locale = isZh ? "zh-CN" : "en-US";
  const flowName = (flow: FlowId) => strings.flows[flow];
  const now = Date.now();

  return (
    <section className="pr-schedule">
      <h2 className="pr-side-label">{strings.schedule.heading}</h2>
      <label className="pr-check">
        <input
          checked={schedule.enabled}
          onChange={(event) => onChange({ enabled: (event.target as HTMLInputElement).checked })}
          type="checkbox"
        />
        <span>{strings.schedule.enable}</span>
      </label>

      {schedule.enabled ? (
        <>
          <div className="pr-field">
            <label className="pr-side-label" htmlFor="pr-schedule-hour">
              {strings.schedule.hourLabel}
            </label>
            <select
              className="pr-input"
              id="pr-schedule-hour"
              onChange={(event) => onChange({ dailyHour: Number(event.target.value) })}
              value={String(schedule.dailyHour)}
            >
              {HOURS.map((hour) => (
                <option key={hour} value={String(hour)}>
                  {hourLabel(hour, locale)}
                </option>
              ))}
            </select>
          </div>

          <div className="pr-field">
            <label className="pr-side-label" htmlFor="pr-schedule-day">
              {strings.schedule.dayLabel}
            </label>
            <select
              className="pr-input"
              id="pr-schedule-day"
              onChange={(event) => onChange({ weeklyDay: Number(event.target.value) })}
              value={String(schedule.weeklyDay)}
            >
              {strings.schedule.days.map((day, index) => (
                <option key={day} value={String(index)}>
                  {day}
                </option>
              ))}
            </select>
          </div>

          {schedule.next ? (
            <p className="pr-schedule-next">
              {schedule.next.at <= now
                ? strings.schedule.due(flowName(schedule.next.flow))
                : strings.schedule.next(
                    flowName(schedule.next.flow),
                    whenLabel(schedule.next.at, locale),
                  )}
            </p>
          ) : null}

          <p className="pr-schedule-note">{strings.schedule.gated}</p>
        </>
      ) : (
        <p className="pr-schedule-note">{strings.schedule.off}</p>
      )}
    </section>
  );
}
