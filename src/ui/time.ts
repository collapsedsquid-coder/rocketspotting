// Display conventions for time. Files store absolute day numbers; nothing here is saved.
//  - Mission time: T−/T+ days from the voyage's departure (the end of its opening stay).
//  - Real time: "in 12 d" / "12 d ago" from today (the snapshot's now_d), or the calendar date.

export type RealMode = 'today' | 'date';

const n = (x: number) => Math.abs(x).toLocaleString('en-US');

export function missionTime(day: number, t0: number): string {
  const rel = day - t0;
  return `T${rel < 0 ? '−' : '+'}${n(rel)}d`;
}

export function fromToday(day: number, now: number): string {
  const rel = day - now;
  return rel === 0 ? 'today' : rel > 0 ? `in ${n(rel)} d` : `${n(rel)} d ago`;
}

export function calendarDate(day: number, epoch: string | undefined): string {
  if (!epoch) return `day ${day}`;
  return new Date(Date.parse(epoch + 'T00:00:00Z') + day * 86400000).toISOString().slice(0, 10);
}

export function realTime(day: number, mode: RealMode, now: number, epoch: string | undefined): string {
  return mode === 'today' ? fromToday(day, now) : calendarDate(day, epoch);
}

export const days = (d: number) => `${n(d)} d`;
