// Services: a repeating plan that several trains can run at once, each on its own windows. A service
// stores how each leg is flown, not when: a crossing as a rule relative to its window (leave so many
// days from the window's best day, take such a share of its trip), a pass as "the moon's best lineup
// around the window". Each run works its own dates out from when the train is ready (the walk does,
// leg by leg). Window legs, moon flybys at either end and arrival options are date-free already;
// planetary flyby chains are tied to their dates, and aren't allowed in a service.

import type { CrossingRule, Day, Id, Leg, PassPlan, Service, ServiceTrain, Voyage, World } from '../data/schema';
import { fixedTransfer, liveLeg } from '../model/live';
import { fallLineups, fallMoon, fallOf, passTotal, type FallPass } from '../model/pass';

/** The window around a day: its best departure day and its trip, and how often it comes. */
function windowAround(w: World, from: Id, to: Id, day: Day): { best: Day; trip: number; period: number } | undefined {
  const l = liveLeg(w, from, to, day, { low: false });
  if ('unsupported' in l || l.departDay === undefined || !l.periodD) return undefined;
  const near = liveLeg(w, from, to, day - l.periodD / 2, { low: false });
  if ('unsupported' in near || near.departDay === undefined) return undefined;
  return { best: near.departDay, trip: near.tripDays, period: l.periodD };
}

/** A crossing on fixed dates as a rule: how far from its window's best day it leaves, and what share of that window's trip it takes. */
export function crossingRule(w: World, from: Id, to: Id, departDay: Day, tofD: number, readyDay?: Day): CrossingRule | undefined {
  const win = windowAround(w, from, to, departDay);
  if (!win) return undefined;
  const r = (x: number, k = 10) => Math.round(x * k) / k;
  // Leaving the day the train is ready (Leave now): leave when ready, every run.
  if (readyDay !== undefined && Math.abs(departDay - readyDay) < 0.5) return { when: 'ready', tof_scale: r(tofD / win.trip, 1000) };
  return { when: 'window', offset_d: r(departDay - win.best), tof_scale: r(tofD / win.trip, 1000) };
}

/** A rule's dates for a run, from when the train is ready: the first window it can make, and its trip. */
export function resolveRule(w: World, from: Id, to: Id, ready: Day, rule: CrossingRule): { depart: Day; tof: number } | undefined {
  if (rule.when === 'ready') {
    const win = windowAround(w, from, to, ready);
    return win ? { depart: ready, tof: win.trip * rule.tof_scale } : undefined;
  }
  const off = rule.offset_d ?? 0;
  let l = liveLeg(w, from, to, ready - off, { low: false });
  if ('unsupported' in l || l.departDay === undefined) return undefined;
  if (l.departDay + off < ready - 0.5 && l.periodD) l = liveLeg(w, from, to, l.departDay + l.periodD / 2, { low: false });
  if ('unsupported' in l || l.departDay === undefined) return undefined;
  return { depart: l.departDay + off, tof: l.tripDays * rule.tof_scale };
}

/** A rule over the next n windows: each run's Δv and trip, and the median and worst. */
export function ruleStats(w: World, from: Id, to: Id, start: Day, rule: CrossingRule, n = 20): { dvs: number[]; days: number[]; median: number; min: number; max: number; medianDays: number } | null {
  const dvs: number[] = [], days: number[] = [];
  let day = start;
  for (let k = 0; k < n; k++) {
    const res = resolveRule(w, from, to, day, rule);
    const t = res && fixedTransfer(w, from, to, res.depart, res.tof);
    if (!res || !t) break;
    dvs.push(t.cost.departureKms + t.cost.arrivalKms + (t.cost.transitKms ?? 0)); days.push(res.tof);
    const win = windowAround(w, from, to, res.depart);
    day = res.depart + (rule.when === 'ready' ? (win?.period ?? 365) : 1) + (win ? win.period / 2 : 0);
    if (rule.when === 'window') day = res.depart - (rule.offset_d ?? 0) + (win?.period ?? 365) / 2;
  }
  if (!dvs.length) return null;
  const s = [...dvs].sort((a, b) => a - b), d = [...days].sort((a, b) => a - b), mid = (x: number[]) => x.length % 2 ? x[x.length >> 1] : (x[(x.length >> 1) - 1] + x[x.length >> 1]) / 2;
  return { dvs, days, median: mid(s), min: s[0], max: s[s.length - 1], medianDays: mid(d) };
}

/**
 * The lineups for a pass at `p` between `a` (the leg before's start) and `b` (the leg after's end),
 * from when the train is ready at `a`, around the crossing's window. As the leg optimizer finds them.
 */
export function passLineupsFrom(w: World, a: Id, p: Id, b: Id, ready: Day): FallPass[] {
  const dir = fallMoon(w, p, a) ? 'out' : fallMoon(w, p, b) ? 'in' : undefined;
  if (!dir) return [];
  const f = fallOf(w, p, dir === 'out' ? a : b);
  if (!f) return [];
  if (dir === 'out') {
    const win = liveLeg(w, p, b, ready + f.days, { low: false });
    if ('unsupported' in win || win.departDay === undefined) return [];
    return fallLineups(w, f, 'out', b, Math.max(ready + f.days, win.departDay - 60), win.departDay + 60, win.tripDays);
  }
  const win = liveLeg(w, a, p, ready, { low: false });
  if ('unsupported' in win || win.departDay === undefined) return [];
  const at = win.departDay + win.tripDays;
  return fallLineups(w, f, 'in', a, Math.max(ready + win.tripDays * 0.8, at - 60), at + 60, win.tripDays).filter(x => x.burnDay - x.tofD >= ready - 0.25);
}

/** A pass's dates for a run: the cheapest lineup around the window, from when the train is ready. */
const passCache = new WeakMap<World, Map<string, PassPlan | undefined>>();
export function resolvePass(w: World, a: Id, p: Id, b: Id, ready: Day): PassPlan | undefined {
  // Kept per world, to the tenth of a day: a walk of a service looks the same lineups up run after run.
  const memo = passCache.get(w) ?? new Map<string, PassPlan | undefined>();
  passCache.set(w, memo);
  const key = `${a}|${p}|${b}|${Math.round(ready * 10)}`;
  if (memo.has(key)) return memo.get(key);
  const out = resolveUncached(w, a, p, b, ready);
  memo.set(key, out);
  return out;
}
function resolveUncached(w: World, a: Id, p: Id, b: Id, ready: Day): PassPlan | undefined {
  const ls = passLineupsFrom(w, a, p, b, ready);
  if (!ls.length) return undefined;
  const best = ls.reduce((x, y) => (passTotal(x) <= passTotal(y) ? x : y));
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return { kind: 'fall', burn_d: r1(best.burnDay), tof_d: r1(best.tofD) };
}

/** What in a leg ties it to particular dates, which a service can't have. */
export function datedLeg(l: Leg): string | undefined {
  if (l.via?.length) return 'a route with planetary flybys is tied to its dates';
  if (l.tof_d !== undefined || l.depart_d !== undefined) return 'a crossing on fixed dates (give it a rule instead)';
  if (l.pass && !l.pass.lineup && l.pass.burn_d !== undefined) return 'a pass on a fixed lineup (give it the nearest lineup instead)';
  return undefined;
}

/** A service as the voyage one of its trains runs (the first train's, by default): the same setup and cycle, repeating. */
export function serviceVoyage(s: Service, train?: ServiceTrain): Voyage {
  const t = train ?? s.trains[0];
  return {
    id: t ? `${s.id}/${t.id}` : s.id, status: t?.status ?? 'draft', repeatable: true,
    ...(s.owner ? { owner: s.owner } : {}), ...(s.notes ? { notes: s.notes } : {}), ...(s.operation ? { operation: s.operation } : {}),
    movers: s.movers, setup: s.setup, legs: s.legs,
  };
}
