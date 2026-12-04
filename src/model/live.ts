// Live course sums from the orbits: any stop to any stop, worked out with patched conics instead of
// read off the stored edges. Level 2 (real planetary orbits and a Lambert solver) finds the
// interplanetary windows and their Δv; level 1 (circular orbits) does the burns at each end and the
// legs inside a planet's system. Where neither models a place (three-body routes to L-points from
// orbits, entries through an atmosphere, orbits whose shape isn't in the data), the stored edge
// stands in, and says so.

import type { Day, Edge, Id, Variant, World } from '../data/schema';
import { estimate, hohmann, lowThrustDays, orbitRadiusKm, PHYS, planetOfNode, synodic, vCirc, PARKING_ALT_KM, floatRadius } from './l1';
import { julianDay, planetState, transfer } from './l2';
import type { TransferCost } from './model';

export interface LiveLeg {
  dvKms: number; tripDays: number;
  kind: 'local' | 'interplanetary';
  /** The burns, where they split: leaving, on the way (corrections, a broken-plane turn), arriving. */
  departureKms?: number; transitKms?: number; arrivalKms?: number;
  /** Days between windows, and the next best departure on or after the day asked; undefined: always open. */
  periodD?: number; departDay?: Day;
  /** Excess speed leaving the first planet and arriving at the second (level 2 windows only). */
  vinfOut?: number; vinfIn?: number;
  /** Phasing loops: whole loops round the Sun on the way. */
  revs?: number;
  /** A low-thrust crossing: its longer burn as a fraction of a lap round the Sun (β; 1 or more spirals). */
  burnLaps?: number;
  /** A low-thrust crossing's three parts, in days: out of the first well, across, into the second. */
  spiralDays?: { out: number; cross: number; in: number };
  method: string; notes: string[];
}

const DAY = 1;
const synthetic = (from: Id, to: Id, kind: Edge['kind'], v: Variant): Edge => ({ id: `${from}-${to}`, from, to, kind, variants: [v] });
const bodyPeriod = (w: World, id: Id) => (w.bodies.find(b => b.id === id)?.position as { period_d?: number } | undefined)?.period_d;

// ---------- interplanetary windows (level 2), cached per world and pair ----------

interface Win { departDay: Day; tofD: number; dv: number; dep: number; arr: number; mid: number; vinf1: number; vinf2: number; revs?: number }
const cache = new WeakMap<World, Map<string, { from: Day; until: Day; wins: Win[] }>>();

// Trip times tried round each window, as fractions of Hohmann's. Planets' windows are sharp and near
// Hohmann's time. Pairs on orbits close together (Ceres and Psyche: a synodic period of decades) have
// a rugged landscape, eccentricity and tilt mattering more than phase, and their best crossings can be
// well off Hohmann's time: those get a wide spread.
const TOF_NARROW = [0.9, 0.95, 1, 1.05, 1.1];
const TOF_WIDE = Array.from({ length: 19 }, (_, k) => 0.7 + 0.05 * k); // 0.7–1.6
export const SLOW_SYNODIC_D = 3650;
const tofFactors = (syn: number) => (syn > SLOW_SYNODIC_D ? TOF_WIDE : TOF_NARROW);

function winsFor(w: World, from: Id, to: Id, hohD: number, syn: number, need: Day, start: Day): Win[] {
  let byWorld = cache.get(w);
  if (!byWorld) cache.set(w, (byWorld = new Map()));
  const key = `${from}>${to}`;
  // The search runs forward from where it first started: asked about an earlier day, it starts again
  // from there (a later first ask would otherwise hide the windows before it).
  let c = byWorld.get(key);
  if (!c || start < c.from) byWorld.set(key, (c = { from: start, until: start, wins: [] }));
  const epochJd = julianDay(w.epoch ?? '2000-01-01');
  const e = synthetic(from, to, 'interplanetary', { id: 'hohmann', time_d: hohD });
  const v = e.variants[0];
  const cost = (day: number, tof: number) => { const t = transfer(w, e, v, epochJd, day, tof); return t && t.arr !== null ? t : null; };
  // Extend the search a few synodic periods at a time until it covers the day needed.
  while (c.until < need + syn) {
    const s0 = c.until, s1 = c.until + 3 * syn, step = Math.max(DAY, syn / 60);
    const grid: { d: number; c: number }[] = [];
    // Each grid day at its best of a few trip times: at Hohmann's alone, eccentric pairs look noisy.
    const grid1 = syn > SLOW_SYNODIC_D ? TOF_WIDE.filter((_, k) => k % 2 === 0) : [1];
    const atBest = (d: number) => Math.min(...grid1.map(f => cost(d, hohD * f)?.cost ?? Infinity));
    for (let d = s0 - step; d <= s1 + step; d += step) grid.push({ d, c: atBest(d) });
    const found: Win[] = [];
    for (let k = 1; k < grid.length - 1; k++) {
      if (!(grid[k].c <= grid[k - 1].c && grid[k].c < grid[k + 1].c) || !isFinite(grid[k].c)) continue;
      let best: Win | null = null;
      for (let d = grid[k].d - step; d <= grid[k].d + step; d += step / 8) for (const f of tofFactors(syn)) {
        const t = cost(d, hohD * f);
        if (t && (!best || t.cost < best.dv)) best = { departDay: d, tofD: t.tofD, dv: t.cost, dep: t.dep, arr: t.arr ?? 0, mid: t.midKms, vinf1: t.vinf1, vinf2: t.vinf2 };
      }
      if (best && best.departDay >= s0 && best.departDay < s1) found.push(best);
    }
    // One window per half synodic period, the cheapest first (a dear dip met first mustn't crowd out a
    // cheaper one beside it); and a dip in a long stretch of dear crossings is no window: keep those
    // within 30% of the stretch's best.
    const fresh: Win[] = [];
    for (const x of found.sort((a, b) => a.dv - b.dv)) if ([...c.wins, ...fresh].every(y => Math.abs(y.departDay - x.departDay) > syn / 2)) fresh.push(x);
    const floor = Math.min(...fresh.map(x => x.dv));
    c.wins.push(...fresh.filter(x => x.dv <= floor * 1.3));
    c.wins.sort((a, b) => a.departDay - b.departDay);
    c.until = s1;
  }
  return c.wins;
}

/**
 * Phasing loops, for pairs on orbits close together whose windows come decades apart: leaving within
 * the coming year (every 30 days) onto an orbit a little faster or slower than the first body's, looping
 * the Sun `n` times and arriving. The cheapest such crossing arriving before `arriveBefore`, its trip
 * times across the loops' span, then refined; multi-revolution Lambert on real orbits.
 */
export function phased(w: World, from: Id, to: Id, ready: Day, n: number, arriveBefore = Infinity): (Win & { revs: number }) | null {
  const pa = planetOfNode(w, from), pb = planetOfNode(w, to);
  const p1 = pa && bodyPeriod(w, pa.id), p2 = pb && bodyPeriod(w, pb.id);
  if (!pa || !pb || !p1 || !p2) return null;
  const pLo = Math.min(p1, p2), pHi = Math.max(p1, p2), tLo = n * pLo * 0.75, tHi = (n + 1) * pHi * 1.05, tStep = pLo / 12;
  const e = synthetic(from, to, 'interplanetary', { id: 'phased', time_d: tLo }), v = e.variants[0], epochJd = julianDay(w.epoch ?? '2000-01-01');
  let best: (Win & { revs: number }) | null = null;
  const tryAt = (d: Day, tof: number) => {
    if (d < ready || d + tof >= arriveBefore) return;
    const t = transfer(w, e, v, epochJd, d, tof, n);
    if (t && t.arr !== null && (!best || t.cost < best.dv)) best = { departDay: d, tofD: tof, dv: t.cost, dep: t.dep, arr: t.arr, mid: t.midKms, vinf1: t.vinf1, vinf2: t.vinf2, revs: n };
  };
  for (let d = ready; d <= ready + 365; d += 30) for (let tof = tLo; tof <= tHi; tof += tStep) tryAt(d, tof);
  const b0 = best as (Win & { revs: number }) | null;
  if (!b0) return null;
  for (let d = b0.departDay - 30; d <= b0.departDay + 30; d += 5) for (let tof = b0.tofD - tStep; tof <= b0.tofD + tStep; tof += tStep / 6) tryAt(d, tof);
  return best;
}

/** The cheapest crossing leaving within the coming year (every ten days), over a wide spread of trip times. */
function soonWin(w: World, from: Id, to: Id, hohD: number, day: Day): Win | null {
  const e = synthetic(from, to, 'interplanetary', { id: 'hohmann', time_d: hohD }), v = e.variants[0], epochJd = julianDay(w.epoch ?? '2000-01-01');
  let best: Win | null = null;
  for (let d = day; d <= day + 365; d += 10) for (const f of TOF_WIDE) {
    const t = transfer(w, e, v, epochJd, d, hohD * f);
    if (t && t.arr !== null && (!best || t.cost < best.dv)) best = { departDay: d, tofD: t.tofD, dv: t.cost, dep: t.dep, arr: t.arr, mid: t.midKms, vinf1: t.vinf1, vinf2: t.vinf2 };
  }
  return best;
}

/** The crossing's long-burn weight: the longer burn as a fraction of the lap at its end (β), to f = β² ÷ (β² + 0.3). */
export const longBurnF = (beta: number) => beta * beta / (beta * beta + LONG_BURN_K);
const LONG_BURN_K = 0.3;
/** Below this β, the burns are short next to a lap and the crossing waits for a window, as a Hohmann does. */
export const LOW_THRUST_WINDOW_BETA = 1;

/**
 * A low-thrust crossing between planets (scripts/lowthrust-transfer.ts, Science Document "Low-thrust
 * crossings between planets"). It spirals out of the first planet's well and down into the second's
 * (Edelbaum: the push there is tiny next to gravity). Between them it flies a Hohmann with long burns:
 * with β the longer burn as a fraction of the lap at its end and f = β² ÷ (β² + 0.3),
 *     Δv ≈ Hohmann + f × (Edelbaum − Hohmann),   time ≈ Hohmann's + burning × (0.5 + 0.5 f).
 * Short burns (a strong push) give Hohmann's sums and its windows; long ones (a weak push, many laps)
 * Edelbaum's spiral with no window.
 */
function lowThrustCrossing(w: World, from: Id, to: Id, day: Day, drive: { thrustKn?: number; ispS?: number; massT?: number }, o: { r1: number; r2: number; syn: number }): LiveLeg | { unsupported: string } {
  const nodeOf = (id: Id) => w.nodes.find(n => n.id === id)!;
  const bodyOf = (id: Id) => w.bodies.find(b => b.id === nodeOf(id).body)!;
  const well = (id: Id) => {
    const n = nodeOf(id), b = bodyOf(id), P = planetOfNode(w, id)!;
    const park = PARKING_ALT_KM[id] !== undefined && PHYS[b.id] ? vCirc(PHYS[b.id].mu, PHYS[b.id].radius_km + PARKING_ALT_KM[id]) : n.kind === 'lpoint' ? 0 : NaN;
    const moon = b.id !== P.id && PHYS[P.id] ? vCirc(PHYS[P.id].mu, orbitRadiusKm(b)!) : 0;
    return park + moon;
  };
  const out = well(from), down = well(to);
  if (!isFinite(out + down)) return { unsupported: 'a spiral from a place of a kind not modelled' };
  const muS = PHYS.sun.mu, h = hohmann(muS, o.r1, o.r2);
  const edel = Math.abs(vCirc(muS, o.r1) - vCirc(muS, o.r2));
  const lap = (r: number) => 2 * Math.PI * Math.sqrt(r ** 3 / muS) / 86400;
  const notes: string[] = [];
  const { thrustKn, ispS, massT } = drive;
  if (!thrustKn || !ispS || !massT) {
    // No consist: the spiral's Δv, the most it can cost; no time.
    return { dvKms: out + edel + down, tripDays: NaN, kind: 'interplanetary', departureKms: out + edel + down, transitKms: 0, arrivalKms: 0,
      method: 'low-thrust spiral (Edelbaum), level 1', notes: ['time needs a consist: thrust and mass'] };
  }
  // Mass and push through the trip: each burn at the mass it starts with.
  const ve = ispS * 9.80665e-3, F = thrustKn; // km/s, kN
  const after = (m: number, dv: number) => m * Math.exp(-dv / ve);
  const push = (m: number) => F / (m * 1000); // km/s²
  const m1 = after(massT, out); // after the climb out of the first well
  // The two burns of the crossing, as a Hohmann's, and how long each takes at the push then.
  const t1 = h.dv1 / push(m1) / 86400, m2 = after(m1, h.dv1), t2 = h.dv2 / push(m2) / 86400;
  const beta = Math.max(t1 / lap(o.r1), t2 / lap(o.r2)), f = longBurnF(beta);
  const cross = h.dv1 + h.dv2 + f * Math.max(0, edel - h.dv1 - h.dv2);
  const m3 = after(m1, cross);
  const outD = lowThrustDays(out, F, ispS, massT), crossBurnD = lowThrustDays(cross, F, ispS, m1), downD = lowThrustDays(down, F, ispS, m3);
  const crossD = h.time_d + crossBurnD * (0.5 + 0.5 * f);
  const dv = out + cross + down, trip = outD + crossD + downD;
  const method = beta < LOW_THRUST_WINDOW_BETA
    ? 'low-thrust: spirals out of and into the wells (Edelbaum), a Hohmann flown with long burns between, level 1'
    : 'low-thrust spiral (Edelbaum; long burns between the planets), level 1';
  notes.push(`between the planets: ${cross.toFixed(2)} km/s over ${Math.round(crossD)} d (Hohmann ${(h.dv1 + h.dv2).toFixed(2)}, spiral ${edel.toFixed(2)}; burns ${beta.toFixed(2)} of a lap)`);
  const base = { dvKms: dv, tripDays: trip, kind: 'interplanetary' as const, departureKms: out, transitKms: cross, arrivalKms: down, burnLaps: beta, spiralDays: { out: outD, cross: crossD, in: downD }, method, notes };
  // Short burns: the crossing is less than a lap, so the planets have to line up as for a Hohmann. The
  // crossing's first burn is centred on the window's best day, after the climb out of the well.
  if (beta < LOW_THRUST_WINDOW_BETA && planetState(planetOfNode(w, from)!.id, 2451545) && planetState(planetOfNode(w, to)!.id, 2451545)) {
    const lead = outD + (t1 / 2);
    const wins = winsFor(w, from, to, h.time_d, o.syn, day + lead, day + lead);
    const next = wins.find(x => x.departDay - lead >= day);
    if (next) return { ...base, periodD: o.syn, departDay: next.departDay - lead };
  }
  if (beta >= LOW_THRUST_WINDOW_BETA) notes.push('a slow spiral of more than a lap: no window to wait for');
  return base;
}

// ---------- one leg ----------

export function liveLeg(w: World, from: Id, to: Id, day: Day, drive: { low: boolean; thrustKn?: number; ispS?: number; massT?: number }): LiveLeg | { unsupported: string } {
  const pa = planetOfNode(w, from), pb = planetOfNode(w, to);
  if (!pa || !pb) return { unsupported: 'a place with no planet' };
  const nodeOf = (id: Id) => w.nodes.find(n => n.id === id)!;
  const bodyOf = (id: Id) => w.bodies.find(b => b.id === nodeOf(id).body)!;
  // Down to or up from a surface under an atmosphere: drag and losses aren't modelled.
  for (const id of [from, to]) if (nodeOf(id).kind === 'surface' && bodyOf(id).atmosphere) return { unsupported: `${nodeOf(id).name ?? id} is under an atmosphere: not modelled` };
  // A float zone is reached from its planet's orbits (level 1 has the sums); not straight from another planet.
  if (nodeOf(from).kind === 'atmosphere' || nodeOf(to).kind === 'atmosphere') {
    if (pa.id !== pb.id) return { unsupported: 'to or from a float zone straight from another planet: go by an orbit' };
    for (const id of [from, to]) if (nodeOf(id).kind === 'atmosphere' && !floatRadius(bodyOf(id).id)) return { unsupported: 'in an atmosphere: not modelled' };
  }

  if (pa.id !== pb.id) {
    const r1 = orbitRadiusKm(pa), r2 = orbitRadiusKm(pb);
    const p1 = bodyPeriod(w, pa.id), p2 = bodyPeriod(w, pb.id);
    if (!r1 || !r2 || !p1 || !p2) return { unsupported: 'a planet without an orbit in the data' };
    const syn = synodic(p1, p2);
    const h = hohmann(PHYS.sun.mu, r1, r2);
    if (drive.low) {
      const cr = lowThrustCrossing(w, from, to, day, drive, { r1, r2, syn });
      return cr;
    }
    if (planetState(pa.id, 2451545) && planetState(pb.id, 2451545)) {
      const wins = winsFor(w, from, to, h.time_d, syn, day, day);
      let next = wins.find(x => x.departDay >= day);
      // Pairs whose windows come decades apart (Ceres and Psyche) are near their best for years at a
      // stretch: where the next window is years off, and a crossing within the coming year costs little
      // more (within 15%), take that.
      // Or loop the Sun a few times on the way (phasing): the earliest arrival within 15% of the window.
      if (next && syn > SLOW_SYNODIC_D && next.departDay - day > 365) {
        const nextArrive = next.departDay + next.tofD;
        const soon = [soonWin(w, from, to, h.time_d, day), ...[1, 2, 3].map(n => phased(w, from, to, day, n, nextArrive))]
          .filter((x): x is Win => !!x && x.dv <= next!.dv * 1.15)
          .sort((a, b) => a.departDay + a.tofD - (b.departDay + b.tofD))[0];
        if (soon) next = soon;
      }
      if (next) return { dvKms: next.dv, tripDays: next.tofD, kind: 'interplanetary', departureKms: next.dep, transitKms: next.mid, arrivalKms: next.arr, periodD: syn, departDay: next.departDay, vinfOut: next.vinf1, vinfIn: next.vinf2, ...(next.revs ? { revs: next.revs } : {}), method: next.revs ? `phasing: ${next.revs} loop${next.revs > 1 ? 's' : ''} round the Sun on the way, multi-revolution Lambert on real orbits, level 2` : 'Lambert on real orbits, level 2', notes: [...(next.mid > 0.005 ? [`includes a ${next.mid.toFixed(2)} km/s mid-course plane change`] : []), ...(next.revs ? ['the two line up only once in decades: rather than wait, it loops the Sun, gaining or losing angle on the target'] : [])] };
    }
    const est = estimate(w, synthetic(from, to, 'interplanetary', { id: 'hohmann', time_d: 1e9 }), { id: 'hohmann', time_d: 1e9 });
    if (est.unsupported || est.dv_kms === undefined) return { unsupported: est.unsupported ?? 'not modelled' };
    return { dvKms: est.dv_kms, tripDays: est.time_d ?? h.time_d, kind: 'interplanetary', departureKms: est.departure_kms, transitKms: 0, arrivalKms: est.arrival_kms, periodD: syn, method: 'Hohmann on circular orbits, level 1 (no window dates: no orbital elements)', notes: est.notes };
  }

  // Within one planet's system: level 1's Hohmann, landing or spiral. Windows inside a system aren't modelled.
  const est = estimate(w, synthetic(from, to, 'local', { id: drive.low ? 'spiral' : 'direct', time_d: 0, ...(drive.low ? { thrust: 'low' as const } : {}) }),
    { id: drive.low ? 'spiral' : 'direct', time_d: 0, ...(drive.low ? { thrust: 'low' as const } : {}) });
  if (est.unsupported || est.dv_kms === undefined) return { unsupported: est.unsupported ?? 'not modelled' };
  let days = est.time_d ?? 0; // a landing or ascent: hours
  if (drive.low) days = drive.thrustKn && drive.ispS && drive.massT ? lowThrustDays(est.dv_kms, drive.thrustKn, drive.ispS, drive.massT) : NaN;
  // A high-thrust hop that splits (two burns: leave one place, arrive at the other) keeps the split,
  // for the course map's view inside a moon's space, which shows only the burn at that end.
  const split = !drive.low && est.departure_kms !== undefined && est.arrival_kms !== undefined ? { departureKms: est.departure_kms, arrivalKms: est.arrival_kms } : {};
  return { dvKms: est.dv_kms, tripDays: days, kind: 'local', method: `${est.method}, level 1`, notes: est.notes, ...split };
}

// ---------- one leg, as the walk flies it ----------

/** Days as the planner shows them: whole days from ten up, tenths below. */
const roundDays = (d: number) => (d >= 10 ? Math.round(d) : Math.round(d * 10) / 10);

/**
 * A live leg in the shape the walk flies a stored edge in: the burns, the trip and the departure day
 * (the next window between planets; at once inside a system). Departing on or after `day`. The same
 * sums as the planner's legs: the walk and the planner fly one model.
 */
export function liveTransfer(w: World, from: Id, to: Id, day: Day, drive: { low: boolean; thrustKn?: number; ispS?: number; massT?: number }):
  { cost: TransferCost; method: string; notes: string[] } | { unsupported: string } {
  const got = liveLeg(w, from, to, day, drive);
  if ('unsupported' in got) return got;
  if (!isFinite(got.dvKms)) return { unsupported: 'an orbit whose shape level 1 can\'t use' };
  const base = { aerocaptureKms: 0, tripDays: isFinite(got.tripDays) ? roundDays(got.tripDays) : 0, departDay: Math.max(day, got.departDay !== undefined ? Math.round(got.departDay) : day),
    offOptimumDays: 0, thrust: drive.low ? 'low' as const : 'high' as const, flyby: false };
  // Burns to the nearest 10 m/s, as the stored edges give theirs (and the planner shows them).
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const out = (c: TransferCost) => ({ cost: { ...c, departureKms: r2(c.departureKms), transitKms: r2(c.transitKms), arrivalKms: r2(c.arrivalKms),
    ...(c.split ? { split: { departureKms: r2(c.split.departureKms), arrivalKms: r2(r2(c.departureKms) - r2(c.split.departureKms)) } } : {}) }, method: got.method, notes: got.notes });
  if (got.kind === 'local') return out({ ...base, kind: 'local', departureKms: got.dvKms, transitKms: 0, arrivalKms: 0,
    ...(got.departureKms !== undefined && got.arrivalKms !== undefined ? { split: { departureKms: got.departureKms, arrivalKms: got.arrivalKms } } : {}) });
  // A low-thrust crossing worked out with a consist: its three parts, each on the main drive.
  if (got.spiralDays && got.departureKms !== undefined) {
    const d = (x: number) => roundDays(x);
    return out({ ...base, kind: 'interplanetary', departureKms: got.departureKms, transitKms: got.transitKms ?? 0, arrivalKms: got.arrivalKms ?? 0,
      spiralDays: { out: d(got.spiralDays.out), cross: d(got.spiralDays.cross), in: d(got.spiralDays.in) } });
  }
  // A spiral between planets with no consist is one long burn: all of it on leaving, as a stored low-thrust edge has it.
  if (drive.low || got.departureKms === undefined) return out({ ...base, kind: 'interplanetary', departureKms: got.dvKms, transitKms: 0, arrivalKms: 0 });
  return out({ ...base, kind: 'interplanetary', departureKms: got.departureKms, transitKms: got.transitKms ?? 0,
    arrivalKms: got.arrivalKms ?? Math.max(0, got.dvKms - got.departureKms - (got.transitKms ?? 0)) });
}

/**
 * A crossing on fixed dates: leaving on `day` exactly (no waiting for a window) and taking `tofD` days,
 * on the planets' real orbits (level 2, the cheaper of a single arc and a broken-plane one). For the
 * leg optimizer's "leave now" and faster crossings. Undefined where the leg isn't between planets
 * or no arc fits.
 */
export function fixedTransfer(w: World, from: Id, to: Id, day: Day, tofD: number, revs = 0): { cost: TransferCost; vinfIn: number; vinfOut: number } | undefined {
  const pa = planetOfNode(w, from), pb = planetOfNode(w, to);
  if (!pa || !pb || pa.id === pb.id) return undefined;
  const t = transfer(w, synthetic(from, to, 'interplanetary', { id: 'fixed', time_d: tofD }), { id: 'fixed', time_d: tofD }, julianDay(w.epoch ?? '2000-01-01'), day, tofD, revs);
  if (!t || t.arr === null || !Number.isFinite(t.dep)) return undefined;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return { vinfIn: t.vinf2, vinfOut: t.vinf1, cost: { kind: 'interplanetary', departureKms: r2(t.dep), transitKms: r2(t.midKms), arrivalKms: r2(t.arr), aerocaptureKms: 0,
    tripDays: Math.round(tofD), departDay: day, offOptimumDays: 0, thrust: 'high', flyby: false } };
}
