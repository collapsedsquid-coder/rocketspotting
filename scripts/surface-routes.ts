// Works out the stored routes onto and off the airless surfaces, and the Callisto L2–Europa crossing,
// from src/model/surface.ts (the climb, with gravity and steering losses at a lander's design T/W of 2,
// and a landing margin). Prints them against what's stored; --fill writes them into the world file.
//
//   npx tsx scripts/surface-routes.ts [--fill]
//
// Two-body sums: the climb to a Lagrange point is onto an ellipse whose top is at the moon's Hill
// radius, then matching the point's motion there; the real three-body figure is a little lower. The
// mass-driver throws aren't redone here: they're engineless and set by the drivers.
import { readFileSync, writeFileSync } from 'node:fs';
import { PHYS } from '../src/model/l1';
import { DESIGN_TWR, HOVER_S, LOSS, idealClimb, lagrange, landingMargin, withLosses } from '../src/model/surface';
import type { World } from '../src/data/schema';

const path = 'scenarios/starter/world.json';
const raw = readFileSync(path, 'utf8'), w = JSON.parse(raw) as World;
const fill = process.argv.includes('--fill');
const loss = 1 + LOSS / DESIGN_TWR ** 2;
const vis = (mu: number, r: number, a: number) => Math.sqrt(mu * (2 / r - 1 / a));
const halfPeriodD = (mu: number, a: number) => Math.PI * Math.sqrt(a ** 3 / mu) / 86400;
const orbit = (id: string) => (w.bodies.find(b => b.id === id)!.position as { orbit_km: number; period_d: number });
const margin = (body: string) => landingMargin(PHYS[body].mu / PHYS[body].radius_km ** 2 * 1000);
const r2 = (x: number) => Math.round(x * 100) / 100, r1 = (x: number) => Math.round(x * 10) / 10;

type Fix = { edge: string; variant: string; dv: number; time?: number; why: string };
const fixes: Fix[] = [];

// Surface ↔ a low orbit 100 km up.
for (const [body, low, surf] of [['luna', 'llo', 'luna_surface'], ['europa', 'europa_orbit', 'europa_surface']] as const) {
  const { mu, radius_km: R } = PHYS[body], ideal = idealClimb(mu, R, 100), up = withLosses(ideal);
  fixes.push({ edge: `${surf}-${low}`, variant: 'ascent', dv: r2(up), why: `ideal ${ideal.toFixed(3)} + losses at T/W ${DESIGN_TWR}` });
  fixes.push({ edge: `${low}-${surf}`, variant: 'landing', dv: r2(up + margin(body)), why: `the climb backwards + ${margin(body).toFixed(3)} to hover a minute and pick the spot` });
}

// Surface ↔ the moon's L2: the burn at the surface (with losses) onto an ellipse up to the Hill radius,
// then matching L2's motion there.
for (const [body, planet, l2, surf, ascent, landing] of [['luna', 'earth', 'luna_l2', 'luna_surface', 'ascent', 'landing'], ['callisto', 'jupiter', 'callisto_l2', 'callisto_surface', 'ascent', 'landing']] as const) {
  const { mu, radius_km: R } = PHYS[body], o = orbit(body), L = lagrange(body, planet, o.orbit_km, o.period_d);
  const a = (R + L.r) / 2, vp = vis(mu, R, a), match = Math.abs(L.w * L.r - vp * R / L.r), up = vp * loss + match;
  const t = r1(halfPeriodD(mu, a));
  fixes.push({ edge: `${surf}-${l2}`, variant: ascent, dv: r2(up), time: t, why: `surface burn ${vp.toFixed(3)} (+ losses) up to ${Math.round(L.r).toLocaleString('en-US')} km, matching L2 there ${match.toFixed(3)}` });
  fixes.push({ edge: `${l2}-${surf}`, variant: landing, dv: r2(up + margin(body)), time: t, why: 'the climb backwards + the landing margin' });
}

// Callisto L2 ↔ Europa: across Jupiter's system down to Europa's orbit, then either straight down to
// the surface (with losses) or into a 100 km orbit. Two ways to leave L2, the cheaper kept:
//   direct: a burn at L2 (just outside Callisto's orbit, moving with it) onto the ellipse to Europa;
//   past Callisto: drop from L2 to a pass 100 km over Callisto and burn there, deep in its well, for the
//   speed the crossing needs (the Oberth effect: far cheaper), then the same crossing from Callisto's orbit.
{
  const muJ = PHYS.jupiter.mu, muC = PHYS.callisto.mu, c = orbit('callisto'), e = orbit('europa');
  const wC = 2 * Math.PI / (c.period_d * 86400), wE = 2 * Math.PI / (e.period_d * 86400);
  const L = lagrange('callisto', 'jupiter', c.orbit_km, c.period_d);
  // Direct from L2.
  const rL = c.orbit_km + L.r, aD = (rL + e.orbit_km) / 2;
  const direct = { dep: wC * rL - vis(muJ, rL, aD), vinf: vis(muJ, e.orbit_km, aD) - wE * e.orbit_km, t: halfPeriodD(muJ, aD), how: 'a burn at L2' };
  // Past Callisto: the drop from L2 (matching its motion, as for the climb), and the burn at the pass.
  const rp = PHYS.callisto.radius_km + 100, aF = (rp + L.r) / 2, aJ = (c.orbit_km + e.orbit_km) / 2;
  const drop = Math.abs(L.w * L.r - vis(muC, rp, aF) * rp / L.r);
  const vinfC = wC * c.orbit_km - vis(muJ, c.orbit_km, aJ);
  const pass = Math.sqrt(vinfC ** 2 + 2 * muC / rp) - vis(muC, rp, aF);
  const past = { dep: drop + pass, vinf: vis(muJ, e.orbit_km, aJ) - wE * e.orbit_km, t: halfPeriodD(muC, aF) + halfPeriodD(muJ, aJ), how: `a drop from L2 (${drop.toFixed(3)}) to a burn 100 km over Callisto (${pass.toFixed(3)})` };
  const way = past.dep < direct.dep ? past : direct;
  console.log(`leaving Callisto L2 for Europa: direct ${direct.dep.toFixed(3)} km/s, past Callisto ${past.dep.toFixed(3)}`);
  const { mu, radius_km: R } = PHYS.europa, t = r1(way.t);
  const down = Math.sqrt(way.vinf ** 2 + 2 * mu / R) * loss;
  const capture = Math.sqrt(way.vinf ** 2 + 2 * mu / (R + 100)) - Math.sqrt(mu / (R + 100));
  fixes.push({ edge: 'callisto_l2-europa_surface', variant: 'transfer_landing', dv: r2(way.dep + down + margin('europa')), time: t, why: `leave by ${way.how}, arrive at Europa at ${way.vinf.toFixed(3)} km/s and come straight down (${down.toFixed(3)} with losses) + the landing margin` });
  fixes.push({ edge: 'europa_surface-callisto_l2', variant: 'ascent_transfer', dv: r2(way.dep + down), time: t, why: `straight up and out of Europa (${down.toFixed(3)} with losses), then the way down from L2 flown backwards (${way.how})` });
  fixes.push({ edge: 'callisto_l2-europa_orbit', variant: 'transfer', dv: r2(way.dep + capture), time: t, why: `leave by ${way.how}, and capture into a 100 km orbit of Europa (${capture.toFixed(3)})` });
  fixes.push({ edge: 'europa_orbit-callisto_l2', variant: 'transfer', dv: r2(way.dep + capture), time: t, why: 'the same, backwards' });
}

// One line in the world file's style: "key": value, separated by ", ".
const oneLine = (x: unknown) => JSON.stringify(x, null, 1).replace(/\n\s*/g, ' ').replace(/([[{]) /g, '$1').replace(/ ([\]}])/g, '$1');
let text = raw;
for (const f of fixes) {
  const edge = w.edges.find(x => x.id === f.edge)!, v = edge.variants.find(x => x.id === f.variant)!;
  console.log(`${f.edge} ${f.variant}: ${v.dv_kms} → ${f.dv} km/s${f.time !== undefined ? `, ${v.time_d} → ${f.time} d` : ''}  (${f.why})`);
  if (!fill) continue;
  // Edit the edge's line in place, keeping the file's layout.
  const lines = text.split('\n'), k = lines.findIndex(l => new RegExp(`^\\{"id": ?"${f.edge}"`).test(l.trim()));
  const e = JSON.parse(lines[k].trim().replace(/,$/, ''));
  const vv = e.variants.find((x: { id: string }) => x.id === f.variant);
  vv.dv_kms = f.dv; if (f.time !== undefined) vv.time_d = f.time;
  e.note = `Worked out by scripts/surface-routes.ts (two-body; the climb with gravity and steering losses at T/W ${DESIGN_TWR}${f.variant.includes('landing') ? `, and ${HOVER_S} s of hovering to pick the spot` : ''}): ${f.why}.`;
  lines[k] = lines[k].slice(0, lines[k].length - lines[k].trimStart().length) + oneLine(e) + (lines[k].trimEnd().endsWith(',') ? ',' : '');
  text = lines.join('\n');
}
if (fill) { JSON.parse(text); writeFileSync(path, text); console.log('written'); }
