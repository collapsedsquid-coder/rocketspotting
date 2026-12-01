import type { Game, Id, InnerWindow } from '../data/schema';
import { PHYS, burnForExcess, escapeDv, planetOfNode, vCirc, visViva } from './l1';
import { brokenPlane, julianDay, lambert, planetState } from './l2';

// The mass-driver Oberth calculator. A retrograde driver on the Moon throws a pod onto an orbit that
// falls to a low perigee; a mover leaves LLO onto the same path, meets it, and at perigee burns for an
// interplanetary target, where the burn buys most. Level 2 for the planets (real orbits); the Moon on a
// circular orbit tilted 5.1° to the ecliptic, at its mean longitude. Each trip is the cheaper of a
// single arc and a broken-plane one (a mid-course burn onto the target). Fast enough to run as the player types:
// a coarse day-by-day scan and a few refining steps per window, about 500 Lambert solutions in all.

const RAD = Math.PI / 180, DAY = 86400, G0 = 9.80665e-3;
const norm = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
const wrap = (d: number) => ((d % 360) + 540) % 360 - 180;
const moonLon = (jd: number) => ((218.3165 + 13.17639648 * (jd - 2451545)) % 360 + 360) % 360; // mean longitude, deg
// The Moon's orbit is tilted 5.145° to the ecliptic, and its node slides backwards once in 18.6 years.
const moonPole = (jd: number): number[] => {
  const node = (125.0445 - 0.0529538083 * (jd - 2451545)) * RAD, i = 5.145 * RAD;
  return [Math.sin(i) * Math.sin(node), -Math.sin(i) * Math.cos(node), Math.cos(i)];
};
const cross3 = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export interface OberthInput {
  target: Id; // an interplanetary edge from LEO, e.g. 'leo-callisto_l2' (its window and flight time are used)
  perigeeAltKm?: number; // default 400
  podT?: number; // pod and cargo, default 20
  mover?: Id; // mover class, default 'liburna'
  tender?: Id; // car type, default 'tender_lh2_225'; '' for none
  movers?: number; // how many of them burn together, default 1
  rendezvousKms?: number; // allowance, default 0.05
  windows?: number; // how many windows to search, default 3
}

export interface OberthOpportunity {
  window: number; optimumDay: number; throwDay: number; burnDay: number; offOptimumD: number;
  vinf: number; latInfDeg: number; // how far the departure points out of the Moon's plane, deg
  midcourseKms: number; // a broken-plane trip's mid-course burn (0 for a single arc)
  planeDeg: number; planeDvKms: number; perigeeBurnKms: number; arrivalKms: number; tofD: number;
  moonElongDeg: number; // the Moon's angle from the Sun at the throw, east positive: its phase (0 is new)
}

/** What the calculator gives the world file, for the fall waypoint's edges. */
export interface OberthFill {
  lloKms: number; // LLO onto the fall, with the rendezvous allowance
  fallDays: number;
  departureKms: number; // the perigee burn at a lineup on the outer optimum (median over the lineups found)
  arrivalKms: number;
  lunarWindow: InnerWindow;
  spreadD: number; // how far the real lineups fall from the stored cycle, at worst
}

export interface OberthResult {
  fall: { apogeeKm: number; perigeeKm: number; vApogee: number; vPerigee: number; days: number; vinfMoon: number; throwKms: number; moverEscapeKms: number };
  opportunities: OberthOpportunity[];
  best?: OberthOpportunity & { totalKms: number; fromLeo: { departKms: number; totalKms: number }; propellant: { oberthT: number; fromLeoT: number; capacityT: number }; burn: { minutes: number; nearPerigeeMinutes: number } };
  fill?: OberthFill;
  problems: string[];
}

export function oberthThrow(g: Game, input: OberthInput): OberthResult {
  const w = g.world;
  const problems: string[] = [];
  const muE = PHYS.earth.mu, muM = PHYS.luna.mu;
  const rP = PHYS.earth.radius_km + (input.perigeeAltKm ?? 400);
  const rLLO = PHYS.luna.radius_km + 100, Rm = PHYS.luna.radius_km;
  const moonBody = w.bodies.find(b => b.id === 'luna');
  const aMoon = (moonBody?.position as { orbit_km?: number } | undefined)?.orbit_km ?? 384400;
  const vMoon = vCirc(muE, aMoon);
  const aFall = (aMoon + rP) / 2;
  const vApo = visViva(muE, aMoon, aFall), vPeri = visViva(muE, rP, aFall);
  const days = Math.PI * Math.sqrt(aFall ** 3 / muE) / DAY;
  const vinfMoon = vMoon - vApo;
  const fall = { apogeeKm: aMoon, perigeeKm: rP, vApogee: vApo, vPerigee: vPeri, days, vinfMoon, throwKms: Math.sqrt(vinfMoon ** 2 + 2 * muM / Rm), moverEscapeKms: escapeDv(muM, rLLO, vinfMoon) };
  const out: OberthResult = { fall, opportunities: [], problems };
  // The driver: a retrograde mass driver on the Moon, fast enough and big enough for the pod.
  const retro = w.structures.filter(st => st.heading === 'retrograde' && w.nodes.find(n => n.id === st.node)?.body === 'luna');
  const typeOf = (id: Id) => g.catalog.facility_types.find(f => f.id === id);
  const podT = input.podT ?? 20;
  if (!retro.length) problems.push('no retrograde mass driver on the Moon yet');
  else {
    const fit = retro.filter(st => (typeOf(st.type)?.dv_kms ?? 0) >= fall.throwKms - 1e-9 && (typeOf(st.type)?.max_t ?? Infinity) >= podT);
    if (!fit.length) {
      const maxKms = Math.max(...retro.map(st => typeOf(st.type)?.dv_kms ?? 0)), maxT = Math.max(...retro.map(st => typeOf(st.type)?.max_t ?? Infinity));
      if (fall.throwKms > maxKms) problems.push(`the throw needs ${fall.throwKms.toFixed(2)} km/s; the retrograde mass driver gives ${maxKms}`);
      if (podT > maxT) problems.push(`a ${podT} t pod is over the retrograde mass driver's ${maxT} t`);
    } else if (fit.every(st => st.hypothetical)) problems.push(`the retrograde mass driver (${fit.map(st => st.id).join(', ')}) is hypothetical`);
  }

  const edge = w.edges.find(e => e.id === input.target);
  if (!edge || edge.kind !== 'interplanetary' || edge.from !== 'leo') { problems.push(`${input.target} isn't an interplanetary route from LEO`); return out; }
  const variant = edge.variants.find(v => v.id === 'hohmann') ?? edge.variants[0];
  const win = variant.window ?? edge.window;
  const planet = planetOfNode(w, edge.to);
  if (!win || !planet || !planetState(planet.id, 2451545)) { problems.push('no window or no orbit for the target'); return out; }
  const epochJd = julianDay(w.epoch ?? '2000-01-01');

  const cost = (o: OberthOpportunity) => o.perigeeBurnKms + o.midcourseKms + o.arrivalKms;
  const at = (day: number): OberthOpportunity | null => {
    let best: OberthOpportunity | null = null;
    for (let k = 0; k <= 10; k++) {
      const tof = variant.time_d * (0.9 + 0.02 * k);
      const s1 = planetState('earth', epochJd + day)!, s2 = planetState(planet.id, epochJd + day + tof)!;
      const arcs = [lambert(s1.r, s2.r, tof * DAY), brokenPlane(s1.r as [number, number, number], s2.r as [number, number, number], tof * DAY, cross3(s1.r, s1.v) as [number, number, number])];
      for (const l of arcs) {
      if (!l) continue;
      const mid = 'midKms' in l ? l.midKms : 0;
      const vi = [l.v1[0] - s1.v[0], l.v1[1] - s1.v[1], l.v1[2] - s1.v[2]];
      const vinf = norm(vi), vinf2 = norm([l.v2[0] - s2.v[0], l.v2[1] - s2.v[1], l.v2[2] - s2.v[2]]);
      const pole = moonPole(epochJd + day - days);
      const lonInf = Math.atan2(vi[1], vi[0]) / RAD, latInf = Math.asin((vi[0] * pole[0] + vi[1] * pole[1] + vi[2] * pole[2]) / vinf) / RAD;
      const e = 1 + rP * vinf * vinf / muE, theta = Math.acos(-1 / e) / RAD;
      const moonNeeded = lonInf - theta + 180;
      const miss = wrap(moonLon(epochJd + day - days) - moonNeeded);
      const vHyp = Math.sqrt(vinf * vinf + 2 * muE / rP);
      const planeDeg = Math.asin(Math.min(1, Math.abs(Math.sin(latInf * RAD)) / Math.sin(theta * RAD))) / RAD;
      const burn = Math.sqrt(vPeri ** 2 + vHyp ** 2 - 2 * vPeri * vHyp * Math.cos(planeDeg * RAD));
      const arr = burnForExcess(w, edge.to, vinf2).dv ?? 0;
      const sE = planetState('earth', epochJd + day - days)!;
      const moonElongDeg = wrap(moonLon(epochJd + day - days) - Math.atan2(-sE.r[1], -sE.r[0]) / RAD);
      const o = { window: 0, optimumDay: 0, throwDay: day - days, burnDay: day, offOptimumD: 0, vinf, latInfDeg: latInf, midcourseKms: mid, planeDeg, planeDvKms: burn - (vHyp - vPeri), perigeeBurnKms: burn, arrivalKms: arr, tofD: tof, moonElongDeg, miss } as OberthOpportunity & { miss: number };
      if (!best || cost(o) < cost(best)) best = o;
      }
    }
    return best;
  };
  const missOf = (o: OberthOpportunity | null) => (o as (OberthOpportunity & { miss: number }) | null)?.miss;

  for (let k = 0; k < (input.windows ?? 3); k++) {
    const opt = win.first_optimum_d + k * win.period_d;
    let prev: OberthOpportunity | null = null;
    for (let day = opt - win.half_width_d; day <= opt + win.half_width_d; day += 1) {
      const cur = at(day);
      const m0 = missOf(prev), m1 = missOf(cur);
      if (prev && cur && m0 !== undefined && m1 !== undefined && Math.sign(m0) !== Math.sign(m1) && Math.abs(m0 - m1) < 90) {
        // Secant steps on the miss angle: the day the Moon is where it must be.
        let a = prev, b = cur;
        for (let i = 0; i < 4; i++) {
          const ma = missOf(a)!, mb = missOf(b)!;
          const d = b.burnDay - mb * (b.burnDay - a.burnDay) / (mb - ma);
          const c = at(d);
          if (!c) break;
          a = b; b = c;
        }
        out.opportunities.push({ ...b, window: k + 1, optimumDay: opt, offOptimumD: b.burnDay - opt });
      }
      prev = cur;
    }
  }
  if (!out.opportunities.length) { problems.push('the Moon never lines up inside these windows'); return out; }

  out.fill = fillFrom(out.opportunities, win, input.rendezvousKms ?? 0.05, fall, rP);

  // The best opportunity, with totals and propellant for the chosen mover, tender and pod.
  const best = out.opportunities.reduce((a, b) => (cost(a) <= cost(b) ? a : b));
  const mc = g.catalog.mover_classes.find(m => m.id === (input.mover ?? 'liburna'));
  const mode = mc?.modes.find(m => m.primary) ?? mc?.modes[0];
  const tender = input.tender === '' ? undefined : g.catalog.car_types.find(c => c.id === (input.tender ?? 'tender_lh2_225'));
  const n = input.movers ?? 1;
  if (!mc || !mode?.isp_s || !mode.thrust_kn) { problems.push('the mover has no rocket to burn with'); return out; }
  const ve = mode.isp_s * G0;
  const dry = n * mc.dry_t + (tender?.dry_t ?? 0) + (input.podT ?? 20);
  const lh2 = (dv: number) => dry * (Math.exp(dv / ve) - 1);
  const rv = input.rendezvousKms ?? 0.05;
  const totalKms = fall.moverEscapeKms + rv + cost(best);
  const departLeo = escapeDv(muE, PHYS.earth.radius_km + 400, best.vinf);
  const capacityT = n * (mode.tank_t ?? 0) + (tender?.capacity_t ?? 0);
  const m0 = dry * Math.exp(cost(best) / ve);
  const burnS = (m0 * (1 - Math.exp(-best.perigeeBurnKms / ve)) * 1000) / ((n * mode.thrust_kn * 1000) / (ve * 1000));
  const nearS = (2 * rP * Math.tan(30 * RAD)) / Math.sqrt(best.vinf ** 2 + 2 * muE / rP);
  out.best = { ...best, totalKms, fromLeo: { departKms: departLeo, totalKms: departLeo + best.midcourseKms + best.arrivalKms }, propellant: { oberthT: lh2(totalKms), fromLeoT: lh2(departLeo + best.midcourseKms + best.arrivalKms), capacityT }, burn: { minutes: burnS / 60, nearPerigeeMinutes: nearS / 60 } };
  if (out.best.propellant.oberthT > capacityT) problems.push(`needs ${Math.round(out.best.propellant.oberthT)} t of propellant; the tanks and tender hold ${capacityT}`);
  if (out.best.burn.minutes > 2 * out.best.burn.nearPerigeeMinutes) problems.push(`the perigee burn takes ${Math.round(out.best.burn.minutes)} min against ${Math.round(out.best.burn.nearPerigeeMinutes)} near perigee: much of the gain leaks away unless it's split or shared`);
  return out;
}

const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };

/**
 * The lineups as a cycle the planner can store. Inside one outer window they come every period (the
 * gap between two in the same window); from one window to the next their place relative to the
 * window's optimum shifts by a steady amount. The half-width is what a perigee anywhere from 200 to
 * 2,000 km buys: a higher perigee turns the departure less, so it points the same way a little later.
 */
function fillFrom(ops: OberthOpportunity[], win: { period_d: number; dv_slope_kms_per_d: number }, rendezvous: number, fall: OberthResult['fall'], rP: number): OberthFill {
  const muE = PHYS.earth.mu;
  const gaps: number[] = [];
  for (let i = 1; i < ops.length; i++) if (ops[i].window === ops[i - 1].window) gaps.push(ops[i].burnDay - ops[i - 1].burnDay);
  const P = gaps.length ? median(gaps) : 29.5306;
  const mod = (x: number) => ((x % P) + P) % P;
  const half = (x: number) => mod(x + P / 2) - P / 2;
  const byWin = new Map<number, number>();
  for (const o of ops) if (!byWin.has(o.window)) byWin.set(o.window, mod(o.offOptimumD));
  const ks = [...byWin.keys()].sort((a, b) => a - b);
  // The shift and first lineup that fit best (least squares on the wrapped misses), by a direct search:
  // the shift is often near half a period, where averaging wrapped differences flips sign.
  const resid = (first: number, shift: number) => ks.map(k => half(byWin.get(k)! - (k - 1) * shift - first));
  let bestFit = { first: 0, shift: 0, err: Infinity };
  for (let sh = 0; sh < P; sh += 0.05) {
    // For a given shift, the best first lineup is the circular mean of what each window says.
    const a = ks.map(k => (2 * Math.PI * (byWin.get(k)! - (k - 1) * sh)) / P);
    const first = mod((Math.atan2(a.reduce((t, x) => t + Math.sin(x), 0), a.reduce((t, x) => t + Math.cos(x), 0)) * P) / (2 * Math.PI));
    const err = resid(first, sh).reduce((t, r) => t + r * r, 0);
    if (err < bestFit.err - 1e-9) bestFit = { first, shift: sh, err };
  }
  const first = bestFit.first, shift = half(bestFit.shift);
  const spreadD = Math.max(...resid(first, bestFit.shift).map(Math.abs));
  // Half-width and slope from the perigee's freedom, at the median v∞.
  const vinf = median(ops.map(o => o.vinf));
  const turn = (r: number) => Math.acos(-1 / (1 + r * vinf * vinf / muE)) / RAD;
  const burnAt = (r: number) => Math.sqrt(vinf * vinf + 2 * muE / r) - visViva(muE, r, (fall.apogeeKm + r) / 2);
  const rLo = PHYS.earth.radius_km + 200, rHi = PHYS.earth.radius_km + 2000;
  const halfWidth = Math.abs(turn(rLo) - turn(rHi)) / 2 / (360 / P);
  const slope = Math.max(0, Math.max(burnAt(rLo), burnAt(rHi)) - burnAt(rP)) / halfWidth;
  const r3 = (x: number) => Math.round(x * 1000) / 1000, r2 = (x: number) => Math.round(x * 100) / 100;
  return {
    lloKms: r2(fall.moverEscapeKms + rendezvous),
    fallDays: r2(fall.days),
    departureKms: r2(median(ops.map(o => o.perigeeBurnKms + o.midcourseKms - Math.abs(o.offOptimumD) * win.dv_slope_kms_per_d))),
    arrivalKms: r2(median(ops.map(o => o.arrivalKms))),
    lunarWindow: { period_d: r2(P), first_optimum_d: r2(first), shift_per_window_d: r2(shift), half_width_d: r2(halfWidth), dv_slope_kms_per_d: r3(slope) },
    spreadD: r2(spreadD),
  };
}
