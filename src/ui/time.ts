// Display conventions for time. Files store absolute day numbers; nothing here is saved.
//  - Mission time: T−/T+ days from the voyage's departure (the end of its prep stay).
//  - Real time: "in 12 d" / "12 d ago" from today (the snapshot's now_d), or the calendar date.

export type RealMode = 'today' | 'date';

const n = (x: number) => Math.abs(x).toLocaleString('en-US', { maximumFractionDigits: 1 });

export function missionTime(day: number, t0: number): string {
  const rel = day - t0;
  return `T${rel < 0 ? '−' : '+'}${n(rel)}d`;
}

/** "in 12 d" / "12 d ago"; beyond two years, in years to one decimal ("in 6.4 y"). */
export function fromToday(day: number, now: number): string {
  const rel = day - now;
  if (rel === 0) return 'today';
  const amount = Math.abs(rel) > 730 ? `${(Math.abs(rel) / 365.25).toFixed(1)}\u00a0y` : `${n(rel)}\u00a0d`;
  return rel > 0 ? `in ${amount}` : `${amount} ago`;
}

export function calendarDate(day: number, epoch: string | undefined): string {
  if (!epoch) return `day ${day}`;
  return new Date(Date.parse(epoch + 'T00:00:00Z') + day * 86400000).toISOString().slice(0, 10);
}

export function realTime(day: number, mode: RealMode, now: number, epoch: string | undefined): string {
  return mode === 'today' ? fromToday(day, now) : calendarDate(day, epoch);
}

export const days = (d: number) => `${n(d)}\u00a0d`;
