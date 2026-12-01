import type { Game, Id } from '../data/schema';
import { PHYS, burnForExcess, escapeDv, planetOfNode, vCirc, visViva } from './l1';
import { julianDay, lambert, planetState } from './l2';

// The mass-driver Oberth calculator. A retrograde driver on the Moon throws a pod onto an orbit that
// falls to a low perigee; a mover leaves LLO onto the same path, meets it, and at perigee burns for an
// interplanetary target, where the burn buys most. Level 2 for the planets (real orbits); the Moon on a
// circular orbit in the ecliptic at its mean longitude. Fast enough to run as the player types:
// a coarse day-by-day scan and a few refining steps per window, about 500 Lambert solutions in all.

const RAD = Math.PI / 180, DAY = 86400, G0 = 9.80665e-3;
const norm = (v: number[]) => Math.hypot(v[0], v[1], v[2]);
const wrap = (d: number) => ((d % 360) + 540) % 360 - 180;
const moonLon = (jd: number) => ((218.3165 + 13.17639648 * (jd - 2451545)) % 360 + 360) % 360; // mean longitude, deg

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
  vinf: number; latInfDeg: number; planeDeg: number; planeDvKms: number; perigeeBurnKms: number; arrivalKms: number; tofD: number;
}

export interface OberthResult {
  fall: { apogeeKm: number; perigeeKm: number; vApogee: number; vPerigee: number; days: number; vinfMoon: number; throwKms: number; moverEscapeKms: number };
  opportunities: OberthOpportunity[];
  best?: OberthOpportunity & { totalKms: number; fromLeo: { departKms: number; totalKms: number }; propellant: { oberthT: number; fromLeoT: number; capacityT: number }; burn: { minutes: number; nearPerigeeMinutes: number } };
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
  // The driver: the world's mass drivers set what can be thrown, and none points retrograde in the starter.
  const drivers = g.catalog.facility_types.filter(f => f.fixed_heading);
  const maxT = Math.max(0, ...drivers.map(f => f.max_t ?? 0)), maxKms = Math.max(0, ...drivers.map(f => f.dv_kms ?? 0));
  if ((input.podT ?? 20) > maxT) problems.push(`a ${input.podT ?? 20} t pod is over the mass driver's ${maxT} t`);
  if (fall.throwKms > maxKms) problems.push(`the throw needs ${fall.throwKms.toFixed(2)} km/s; the mass driver gives ${maxKms}`);
  if (!w.structures.some(s => s.heading === 'retrograde' && w.nodes.find(n => n.id === s.node)?.body === 'luna')) problems.push('no retrograde mass driver on the Moon yet');

  const edge = w.edges.find(e => e.id === input.target);
  if (!edge || edge.kind !== 'interplanetary' || edge.from !== 'leo') { problems.push(`${input.target} isn't an interplanetary route from LEO`); return out; }
  const variant = edge.variants.find(v => v.id === 'hohmann') ?? edge.variants[0];
  const win = variant.window ?? edge.window;
  const planet = planetOfNode(w, edge.to);
  if (!win || !planet || !planetState(planet.id, 2451545)) { problems.push('no window or no orbit for the target'); return out; }
  const epochJd = julianDay(w.epoch ?? '2000-01-01');

  const at = (day: number): OberthOpportunity | null => {
    let best: OberthOpportunity | null = null;
    for (let k = 0; k <= 10; k++) {
      const tof = variant.time_d * (0.9 + 0.02 * k);
      const s1 = planetState('earth', epochJd + day)!, s2 = planetState(planet.id, epochJd + day + tof)!;
      const l = lambert(s1.r, s2.r, tof * DAY);
      if (!l) continue;
      const vi = [l.v1[0] - s1.v[0], l.v1[1] - s1.v[1], l.v1[2] - s1.v[2]];
      const vinf = norm(vi), vinf2 = norm([l.v2[0] - s2.v[0], l.v2[1] - s2.v[1], l.v2[2] - s2.v[2]]);
      const lonInf = Math.atan2(vi[1], vi[0]) / RAD, latInf = Math.asin(vi[2] / vinf) / RAD;
      const e = 1 + rP * vinf * vinf / muE, theta = Math.acos(-1 / e) / RAD;
      const moonNeeded = lonInf - theta + 180;
      const miss = wrap(moonLon(epochJd + day - days) - moonNeeded);
      const vHyp = Math.sqrt(vinf * vinf + 2 * muE / rP);
      const planeDeg = Math.asin(Math.min(1, Math.abs(Math.sin(latInf * RAD)) / Math.sin(theta * RAD))) / RAD;
      const burn = Math.sqrt(vPeri ** 2 + vHyp ** 2 - 2 * vPeri * vHyp * Math.cos(planeDeg * RAD));
      const arr = burnForExcess(w, edge.to, vinf2).dv ?? 0;
      const o = { window: 0, optimumDay: 0, throwDay: day - days, burnDay: day, offOptimumD: 0, vinf, latInfDeg: latInf, planeDeg, planeDvKms: burn - (vHyp - vPeri), perigeeBurnKms: burn, arrivalKms: arr, tofD: tof, miss } as OberthOpportunity & { miss: number };
      if (!best || o.perigeeBurnKms + o.arrivalKms < best.perigeeBurnKms + best.arrivalKms) best = o;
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

  // The best opportunity, with totals and propellant for the chosen mover, tender and pod.
  const best = out.opportunities.reduce((a, b) => (a.perigeeBurnKms + a.arrivalKms <= b.perigeeBurnKms + b.arrivalKms ? a : b));
  const mc = g.catalog.mover_classes.find(m => m.id === (input.mover ?? 'liburna'));
  const mode = mc?.modes.find(m => m.primary) ?? mc?.modes[0];
  const tender = input.tender === '' ? undefined : g.catalog.car_types.find(c => c.id === (input.tender ?? 'tender_lh2_225'));
  const n = input.movers ?? 1;
  if (!mc || !mode?.isp_s || !mode.thrust_kn) { problems.push('the mover has no rocket to burn with'); return out; }
  const ve = mode.isp_s * G0;
  const dry = n * mc.dry_t + (tender?.dry_t ?? 0) + (input.podT ?? 20);
  const lh2 = (dv: number) => dry * (Math.exp(dv / ve) - 1);
  const rv = input.rendezvousKms ?? 0.05;
  const totalKms = fall.moverEscapeKms + rv + best.perigeeBurnKms + best.arrivalKms;
  const departLeo = escapeDv(muE, PHYS.earth.radius_km + 400, best.vinf);
  const capacityT = n * (mode.tank_t ?? 0) + (tender?.capacity_t ?? 0);
  const m0 = dry * Math.exp((best.perigeeBurnKms + best.arrivalKms) / ve);
  const burnS = (m0 * (1 - Math.exp(-best.perigeeBurnKms / ve)) * 1000) / ((n * mode.thrust_kn * 1000) / (ve * 1000));
  const nearS = (2 * rP * Math.tan(30 * RAD)) / Math.sqrt(best.vinf ** 2 + 2 * muE / rP);
  out.best = { ...best, totalKms, fromLeo: { departKms: departLeo, totalKms: departLeo + best.arrivalKms }, propellant: { oberthT: lh2(totalKms), fromLeoT: lh2(departLeo + best.arrivalKms), capacityT }, burn: { minutes: burnS / 60, nearPerigeeMinutes: nearS / 60 } };
  if (out.best.propellant.oberthT > capacityT) problems.push(`needs ${Math.round(out.best.propellant.oberthT)} t of propellant; the tanks and tender hold ${capacityT}`);
  if (out.best.burn.minutes > 2 * out.best.burn.nearPerigeeMinutes) problems.push(`the perigee burn takes ${Math.round(out.best.burn.minutes)} min against ${Math.round(out.best.burn.nearPerigeeMinutes)} near perigee: much of the gain leaks away unless it's split or shared`);
  return out;
}
