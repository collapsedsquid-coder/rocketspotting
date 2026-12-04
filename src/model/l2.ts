import type { Edge, Id, Variant, World } from '../data/schema';
import { AU_KM, PHYS, burnForExcess, planetOfNode, synodic } from './l1';

// Level 2: real (approximate) orbital elements and a Lambert solver, as a verifier. Planets move on
// their real eccentric, inclined orbits (JPL's approximate elements, valid 3000 BC to 3000 AD, so
// fine for 2087); moons stay on circular orbits (level 1). For each interplanetary edge it searches
// departure dates and flight times (a pork-chop search) for the cheapest transfers, which gives the
// real window dates, how much windows differ, how fast cost rises off the best day, and transfers
// of a set length (the "fast" variants level 1 can't do). Still patched conics, no flybys.

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3) => Math.sqrt(dot(a, a));
const RAD = Math.PI / 180;
const DAY_S = 86400;
const MU_SUN = PHYS.sun.mu;

// ---------- ephemeris ----------

/** Keplerian elements at J2000 and rates per Julian century (JPL, Standish: table 2a and 2b).
 *  a (AU), e, i (deg), L mean longitude (deg), lp longitude of perihelion (deg), node (deg);
 *  b, c, s, f: extra terms in the mean anomaly for Jupiter and Saturn. */
interface Elements { a: [number, number]; e: [number, number]; i: [number, number]; L: [number, number]; lp: [number, number]; node: [number, number]; b?: number; c?: number; s?: number; f?: number }

export const ELEMENTS: Record<Id, Elements> = {
  mercury: { a: [0.38709843, 0.00000000], e: [0.20563661, 0.00002123], i: [7.00559432, -0.00590158], L: [252.25166724, 149472.67486623], lp: [77.45771895, 0.15940013], node: [48.33961819, -0.12214182] },
  venus: { a: [0.72332102, -0.00000026], e: [0.00676399, -0.00005107], i: [3.40510, 0.00043494], L: [181.97970850, 58517.81560260], lp: [131.76755713, 0.05679648], node: [76.67261496, -0.27274174] },
  earth: { a: [1.00000018, -0.00000003], e: [0.01673163, -0.00003661], i: [-0.00054346, -0.01337178], L: [100.46691572, 35999.37306329], lp: [102.93005885, 0.31795260], node: [-5.11260389, -0.24123856] },
  mars: { a: [1.52371243, 0.00000097], e: [0.09336511, 0.00009149], i: [1.85181869, -0.00724757], L: [-4.56813164, 19140.29934243], lp: [-23.91744784, 0.45223625], node: [49.71320984, -0.26852431] },
  jupiter: { a: [5.20248019, -0.00002864], e: [0.04853590, 0.00018026], i: [1.29861416, -0.00322699], L: [34.33479152, 3034.90371757], lp: [14.27495244, 0.18199196], node: [100.29282654, 0.13024619], b: -0.00012452, c: 0.06064060, s: -0.35635438, f: 38.35125000 },
  saturn: { a: [9.54149883, -0.00003065], e: [0.05550825, -0.00032044], i: [2.49424102, 0.00451969], L: [50.07571329, 1222.11494724], lp: [92.86136063, 0.54179478], node: [113.63998702, -0.25015002], b: 0.00025899, c: -0.13434469, s: 0.87320147, f: 38.35125000 },
  uranus: { a: [19.18797948, -0.00020455], e: [0.04685740, -0.00001550], i: [0.77298127, -0.00180155], L: [314.20276625, 428.49512595], lp: [172.43404441, 0.09266985], node: [73.96250215, 0.05739699], b: 0.00058331, c: -0.97731848, s: 0.17689245, f: 7.67025000 },
  neptune: { a: [30.06952752, 0.00006447], e: [0.00895439, 0.00000818], i: [1.77005520, 0.00022400], L: [304.22289287, 218.46515314], lp: [46.68158724, 0.01009938], node: [131.78635853, -0.00606302], b: -0.00041348, c: 0.68346318, s: -0.10162547, f: 7.67025000 },
};

/** 16 Psyche: osculating elements at JD 2460200.5 (13 September 2023), propagated two-body. */
const PSYCHE = { epochJd: 2460200.5, a: 2.924, e: 0.1342, i: 3.096, node: 150.03, w: 229.41, M: 243.16 };
// 162173 Ryugu, MPC elements at epoch JD 2460800.5 (2025-05-05).
const RYUGU = { epochJd: 2460800.5, a: 1.19096, e: 0.19105, i: 5.8667, node: 251.2936, w: 211.6098, M: 118.9955 };
// Main-belt asteroids and Pluto: JPL small-body database osculating elements (heliocentric, J2000
// ecliptic), propagated two-body. Pluto's are at JD 2457588.5 (2016); the rest at JD 2461200.5 (2026).
const sbdb = (epochJd: number, a: number, e: number, i: number, node: number, w: number, M: number) => ({ epochJd, a, e, i, node, w, M });
const SMALL_BODIES: Record<Id, typeof PSYCHE> = {
  psyche: PSYCHE, ryugu: RYUGU,
  ceres: sbdb(2461200.5, 2.765552595034094, 0.07969229514816586, 10.58802780183462, 80.24862682043221, 73.29421453021587, 274.4193463761342),
  vesta: sbdb(2461200.5, 2.361365965127599, 0.09020374382834395, 7.143925545058711, 103.701293265032, 151.4686478221564, 81.19015607686903),
  pallas: sbdb(2461200.5, 2.769559010737709, 0.2307000995648547, 34.93279321851542, 172.8866193357694, 310.9699161652136, 254.2496521742734),
  hygiea: sbdb(2461200.5, 3.150974033963701, 0.1067092741240963, 3.829529946447122, 283.1198927508594, 312.4242387344704, 252.0344242359649),
  juno: sbdb(2461200.5, 2.670989527103278, 0.2556999836681878, 12.98659236598085, 169.8115953492418, 247.8950743075613, 262.7322944883855),
  hebe: sbdb(2461200.5, 2.425661373187056, 0.2022549972879026, 14.73627701122621, 138.6133210652024, 239.7304536745098, 44.72118803216504),
  lutetia: sbdb(2461200.5, 2.434430742712361, 0.1647703512177245, 3.064452891064415, 80.83855721319993, 249.8802780888828, 298.7726414605465),
  themis: sbdb(2461200.5, 3.143997721720467, 0.115379978796777, 0.7366196417446064, 36.39075346960584, 109.2217643897621, 92.01695639431603),
  pluto: sbdb(2457588.5, 39.58862938517124, 0.2518378778576892, 17.14771140999114, 110.2923840543057, 113.7090015158565, 38.68366347318184),
};

export function julianDay(isoDate: string): number {
  const [y0, m0, d] = isoDate.split('-').map(Number);
  const y = m0 <= 2 ? y0 - 1 : y0, m = m0 <= 2 ? m0 + 12 : m0;
  const A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
}

function solveKepler(M: number, e: number): number {
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 50; k++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-12) break;
  }
  return E;
}

/** Position (km) and velocity (km/s) from elements, in the J2000 ecliptic frame. */
function stateFrom(aKm: number, e: number, iDeg: number, nodeDeg: number, wDeg: number, Mrad: number): { r: V3; v: V3 } {
  const E = solveKepler(((Mrad % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI, e);
  const n = Math.sqrt(MU_SUN / aKm ** 3);
  const cE = Math.cos(E), sE = Math.sin(E), q = Math.sqrt(1 - e * e), den = 1 - e * cE;
  const xp = aKm * (cE - e), yp = aKm * q * sE;
  const vxp = (-aKm * n * sE) / den, vyp = (aKm * n * q * cE) / den;
  const [O, w, I] = [nodeDeg * RAD, wDeg * RAD, iDeg * RAD];
  const cO = Math.cos(O), sO = Math.sin(O), cw = Math.cos(w), sw = Math.sin(w), cI = Math.cos(I), sI = Math.sin(I);
  const rot = (x: number, y: number): V3 => [
    (cw * cO - sw * sO * cI) * x + (-sw * cO - cw * sO * cI) * y,
    (cw * sO + sw * cO * cI) * x + (-sw * sO + cw * cO * cI) * y,
    (sw * sI) * x + (cw * sI) * y,
  ];
  return { r: rot(xp, yp), v: rot(vxp, vyp) };
}

/** A planet's heliocentric state on Julian day jd. */
export function planetState(id: Id, jd: number): { r: V3; v: V3 } | null {
  const sb = SMALL_BODIES[id];
  if (sb) {
    const aKm = sb.a * AU_KM;
    const M = sb.M * RAD + Math.sqrt(MU_SUN / aKm ** 3) * (jd - sb.epochJd) * DAY_S;
    return stateFrom(aKm, sb.e, sb.i, sb.node, sb.w, M);
  }
  const el = ELEMENTS[id];
  if (!el) return null;
  const T = (jd - 2451545.0) / 36525;
  const at = (x: [number, number]) => x[0] + x[1] * T;
  const a = at(el.a), e = at(el.e), i = at(el.i), L = at(el.L), lp = at(el.lp), node = at(el.node);
  let M = L - lp;
  if (el.b !== undefined) M += el.b * T * T + el.c! * Math.cos(el.f! * T * RAD) + el.s! * Math.sin(el.f! * T * RAD);
  return stateFrom(a * AU_KM, e, i, node, lp - node, M * RAD);
}

/** Heliocentric ecliptic longitude (degrees, 0-360) of a planet on day jd. */
export const longitude = (id: Id, jd: number) => {
  const s = planetState(id, jd)!;
  return ((Math.atan2(s.r[1], s.r[0]) / RAD) % 360 + 360) % 360;
};

// ---------- Lambert ----------

function stumpffC(z: number) { return z > 1e-8 ? (1 - Math.cos(Math.sqrt(z))) / z : z < -1e-8 ? (Math.cosh(Math.sqrt(-z)) - 1) / -z : 0.5 - z / 24; }
function stumpffS(z: number) {
  if (z > 1e-8) { const s = Math.sqrt(z); return (s - Math.sin(s)) / s ** 3; }
  if (z < -1e-8) { const s = Math.sqrt(-z); return (Math.sinh(s) - s) / s ** 3; }
  return 1 / 6 - z / 120;
}

/** The prograde, less-than-one-revolution transfer from r1 to r2 in dt seconds (universal variables,
 *  solved by bisection, which is slow but never wanders off). Returns the velocities at each end. */
export function lambert(r1: V3, r2: V3, dt: number, mu = MU_SUN): { v1: V3; v2: V3 } | null {
  const r1n = norm(r1), r2n = norm(r2);
  const c = cross(r1, r2);
  let dth = Math.acos(Math.max(-1, Math.min(1, dot(r1, r2) / (r1n * r2n))));
  if (c[2] < 0) dth = 2 * Math.PI - dth;
  const A = Math.sin(dth) * Math.sqrt((r1n * r2n) / (1 - Math.cos(dth)));
  if (!isFinite(A) || Math.abs(A) < 1e-9) return null;
  const y = (z: number) => r1n + r2n + (A * (z * stumpffS(z) - 1)) / Math.sqrt(stumpffC(z));
  const F = (z: number) => { const yz = y(z); return (yz / stumpffC(z)) ** 1.5 * stumpffS(z) + A * Math.sqrt(yz) - Math.sqrt(mu) * dt; };
  let lo = -4 * Math.PI ** 2, hi = 4 * Math.PI ** 2 - 1e-6;
  while (y(lo) < 0 && lo < hi) lo += 0.1; // y must be positive
  if (y(lo) < 0) return null;
  if (F(lo) > 0 || F(hi) < 0) return null; // no zero-revolution solution of this length
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    if (F(mid) > 0) hi = mid; else lo = mid;
    if (hi - lo < 1e-12) break;
  }
  const z = (lo + hi) / 2, yz = y(z);
  const f = 1 - yz / r1n, g = A * Math.sqrt(yz / mu), gdot = 1 - yz / r2n;
  return { v1: mul(sub(r2, mul(r1, f)), 1 / g), v2: mul(sub(mul(r2, gdot), r1), 1 / g) };
}

/**
 * The prograde transfers from r1 to r2 in dt seconds that loop the Sun `revs` whole times on the way
 * (revs ≥ 1): phasing loops. Universal variables again, z now between (2πN)² and (2π(N+1))², where the
 * trip time has a single low point: none if dt is under it, else two, a long-period loop (z below the
 * low point) and a short-period one (above). Each by bisection.
 */
export function lambertRevs(r1: V3, r2: V3, dt: number, revs: number, mu = MU_SUN): { v1: V3; v2: V3 }[] {
  if (revs < 1) { const l = lambert(r1, r2, dt, mu); return l ? [l] : []; }
  const r1n = norm(r1), r2n = norm(r2);
  const c = cross(r1, r2);
  let dth = Math.acos(Math.max(-1, Math.min(1, dot(r1, r2) / (r1n * r2n))));
  if (c[2] < 0) dth = 2 * Math.PI - dth;
  const A = Math.sin(dth) * Math.sqrt((r1n * r2n) / (1 - Math.cos(dth)));
  if (!isFinite(A) || Math.abs(A) < 1e-9) return [];
  const y = (z: number) => r1n + r2n + (A * (z * stumpffS(z) - 1)) / Math.sqrt(stumpffC(z));
  const T = (z: number) => { const yz = y(z); return yz > 0 ? ((yz / stumpffC(z)) ** 1.5 * stumpffS(z) + A * Math.sqrt(yz)) / Math.sqrt(mu) : NaN; };
  const lo0 = (2 * Math.PI * revs) ** 2, hi0 = (2 * Math.PI * (revs + 1)) ** 2, pad = (hi0 - lo0) * 1e-6;
  // The low point of the trip time, by golden section (where y > 0; NaN counts as dear).
  const Tm = (z: number) => { const t = T(z); return Number.isFinite(t) ? t : Infinity; };
  let a = lo0 + pad, b = hi0 - pad;
  const gr = (Math.sqrt(5) - 1) / 2;
  let x1 = b - gr * (b - a), x2 = a + gr * (b - a), f1 = Tm(x1), f2 = Tm(x2);
  for (let k = 0; k < 100 && b - a > 1e-9; k++) {
    if (f1 < f2) { b = x2; x2 = x1; f2 = f1; x1 = b - gr * (b - a); f1 = Tm(x1); }
    else { a = x1; x1 = x2; f1 = f2; x2 = a + gr * (b - a); f2 = Tm(x2); }
  }
  const zMin = (a + b) / 2;
  if (!(Tm(zMin) < dt)) return [];
  const solve = (lo: number, hi: number, falling: boolean) => {
    // T falls from lo to zMin and rises from zMin to hi.
    for (let k = 0; k < 200 && hi - lo > 1e-12; k++) {
      const mid = (lo + hi) / 2, t = Tm(mid);
      if ((t > dt) === falling) lo = mid; else hi = mid;
    }
    const z = (lo + hi) / 2, yz = y(z);
    if (!(yz > 0) || Math.abs(Tm(z) - dt) > dt * 1e-6) return null;
    const f = 1 - yz / r1n, g = A * Math.sqrt(yz / mu), gdot = 1 - yz / r2n;
    return { v1: mul(sub(r2, mul(r1, f)), 1 / g), v2: mul(sub(mul(r2, gdot), r1), 1 / g) };
  };
  return [solve(lo0 + pad, zMin, true), solve(zMin, hi0 - pad, false)].filter((x): x is { v1: V3; v2: V3 } => !!x);
}

// ---------- broken-plane transfers ----------

const rotate = (v: V3, k: V3, a: number): V3 => {
  const c = Math.cos(a), sn = Math.sin(a), kv = cross(k, v), d = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * sn + k[0] * d, v[1] * c + kv[1] * sn + k[1] * d, v[2] * c + kv[2] * sn + k[2] * d];
};

/**
 * A broken-plane transfer: flown in the plane with normal `n` (the departure planet's orbital plane)
 * to the target's place projected into it, then a mid-course burn swings
 * the rest of the trip up or down onto the real target. Near a 180° transfer a single arc has to tilt
 * steeply to reach a target slightly out of plane, and costs far too much at both ends; real missions
 * split it like this. The mid-course burn turns only the sideways part of the velocity, wherever along
the way that costs least. Null when the
 * transfer is under about 100°, where a single arc is fine.
 */
export function brokenPlane(r1: V3, r2: V3, dt: number, n: V3, mu = MU_SUN): { v1: V3; v2: V3; midKms: number } | null {
  const nh = mul(n, 1 / norm(n));
  const r2n = norm(r2);
  const out = dot(r2, nh);
  let r2p = sub(r2, mul(nh, out));
  r2p = mul(r2p, r2n / norm(r2p));
  const delta = Math.asin(Math.max(-1, Math.min(1, out / r2n)));
  const l = lambert(r1, r2p, dt, mu);
  if (!l) return null;
  const h = cross(r1, l.v1), hm = norm(h), hh = mul(h, 1 / hm);
  // The transfer angle, and the point 90° before arrival.
  const ang = (a: V3, b: V3) => { const x = Math.atan2(dot(cross(a, b), hh), dot(a, b)); return x < 0 ? x + 2 * Math.PI : x; };
  const dth = ang(r1, r2p);
  if (dth < 100 * RAD) return null;
  const e = sub(mul(cross(l.v1, h), 1 / mu), mul(r1, 1 / norm(r1)));
  const em = norm(e);
  const eh = em > 1e-6 ? mul(e, 1 / em) : mul(r1, 1 / norm(r1));
  const th2 = ang(eh, r2p);
  const p = (hm * hm) / mu, ee = em > 1e-6 ? em : 0;
  // The cheapest place for it: further along, the trip is slower but has to turn more, because the
  // turn has less distance left to lift the arrival out of the plane (sin turn = sin δ ÷ sin left).
  let bestM = { cost: Infinity, thm: 0, phi: 0 };
  for (let left = 10 * RAD; left <= Math.min(170 * RAD, dth - 5 * RAD); left += 1 * RAD) {
    const s = Math.sin(delta) / Math.sin(left);
    if (Math.abs(s) >= 1) continue;
    const phi = Math.asin(s), thm = th2 - left;
    const cost = 2 * (hm / (p / (1 + ee * Math.cos(thm)))) * Math.abs(Math.sin(phi / 2));
    if (cost < bestM.cost) bestM = { cost, thm, phi };
  }
  if (!isFinite(bestM.cost)) return null;
  const km = rotate(eh, hh, bestM.thm); // unit vector to the mid-course point
  const midKms = bestM.cost;
  // Turn the rest of the trip about the mid-course point's direction, whichever way reaches the target.
  let a = bestM.phi;
  if (dot(rotate(r2p, km, a), nh) * out < 0) a = -a;
  return { v1: l.v1, v2: rotate(l.v2, km, a), midKms };
}

// ---------- transfers and the pork-chop search ----------

export interface Transfer { departDay: number; tofD: number; vinf1: number; vinf2: number; dep: number; arr: number | null; midKms: number; cost: number }

/** One transfer for an edge, departing on game day `day` (days from the world's epoch): the single arc
 *  or the broken-plane one, whichever costs less in all. */
export function transfer(w: World, e: Edge, v: Variant, epochJd: number, day: number, tofD: number, revs = 0): Transfer | null {
  const pa = planetOfNode(w, e.from), pb = planetOfNode(w, e.to);
  if (!pa || !pb) return null;
  const s1 = planetState(pa.id, epochJd + day), s2 = planetState(pb.id, epochJd + day + tofD);
  if (!s1 || !s2) return null;
  // With phasing loops: both multi-revolution arcs (no broken plane: a long loop has room to turn).
  const arcs = revs > 0 ? lambertRevs(s1.r, s2.r, tofD * DAY_S, revs) : [lambert(s1.r, s2.r, tofD * DAY_S), brokenPlane(s1.r, s2.r, tofD * DAY_S, cross(s1.r, s1.v))];
  let best: Transfer | null = null;
  for (const l of arcs) {
    if (!l) continue;
    const vinf1 = norm(sub(l.v1, s1.v)), vinf2 = norm(sub(l.v2, s2.v));
    const dep = burnForExcess(w, e.from, vinf1).dv;
    if (dep === null) continue;
    const arr = v.flyby ? 0 : burnForExcess(w, e.to, vinf2).dv;
    const midKms = 'midKms' in l ? (l.midKms as number) : 0;
    const t = { departDay: day, tofD, vinf1, vinf2, dep, arr, midKms, cost: dep + (arr ?? 0) + midKms };
    if (!best || t.cost < best.cost) best = t;
  }
  return best;
}

export interface WindowFound { optimum: Transfer; slope?: number }
export interface L2Result {
  edge: Id; variant: Id; unsupported?: string;
  windows: WindowFound[]; // in order, from the epoch
  fixedTof: boolean; // the variant's own flight time (fast and flyby variants) rather than the best one
  arrivalUnknown: boolean; // the arrival burn needs an orbit shape not in the data: cost is departure only
}

/** Search an edge variant's departures over `span` days from the epoch for its windows. */
export function searchWindows(w: World, e: Edge, v: Variant, span?: number): L2Result {
  const out: L2Result = { edge: e.id, variant: v.id, windows: [], fixedTof: false, arrivalUnknown: false };
  if (e.kind !== 'interplanetary') return { ...out, unsupported: 'local edge' };
  if (v.window === null) return { ...out, unsupported: 'no window (sail)' };
  if (w.nodes.find(n => n.id === e.from)?.pass_through) return { ...out, unsupported: 'leaves from an orbit trains pass through: the Oberth calculator checks it' };
  const pa = planetOfNode(w, e.from), pb = planetOfNode(w, e.to);
  if (!pa || !pb || !planetState(pa.id, 2451545) || !planetState(pb.id, 2451545)) return { ...out, unsupported: 'no elements for a planet' };
  const epochJd = julianDay(w.epoch ?? '2000-01-01');
  const period = (id: Id) => { const p = w.bodies.find(b => b.id === id)?.position as { period_d?: number } | undefined; return p?.period_d ?? 365.25; };
  const syn = synodic(period(pa.id), period(pb.id));
  const hohmannD = v.time_d; // the stored Hohmann time is a fine centre for the search
  out.fixedTof = !!v.flyby || v.id !== 'hohmann';
  // Near-Hohmann flight times only: with a wide range, outer-to-inner trips can match Earth's phase
  // by flying months longer or shorter, which smears the windows into a flat, uninformative curve.
  const tofs = out.fixedTof ? [v.time_d] : Array.from({ length: 11 }, (_, k) => hohmannD * (0.9 + 0.02 * k));
  const best = (day: number, set = tofs) => {
    let b: Transfer | null = null;
    for (const tof of set) {
      const t = transfer(w, e, v, epochJd, day, tof);
      if (t && (!b || t.cost < b.cost)) b = t;
    }
    return b;
  };
  const probe = transfer(w, e, v, epochJd, 0, v.time_d);
  if (probe && probe.arr === null) out.arrivalUnknown = true;
  const total = span ?? Math.max(3 * syn, 800);
  const step = Math.max(1, syn / 120);
  const grid: (Transfer | null)[] = [];
  // Find the windows at the stored flight time, so they come out sharp, a synodic period apart; then
  // let the flight time vary for each window's best transfer.
  for (let d = 0; d <= total; d += step) grid.push(best(d, [v.time_d]));
  // Windows: local minima of the best cost by departure day, refined. Small wiggles between windows
  // also make minima, so keep only the cheapest within half a synodic period of each other.
  const found: WindowFound[] = [];
  for (let k = 1; k < grid.length - 1; k++) {
    const a = grid[k - 1], b = grid[k], c = grid[k + 1];
    if (!a || !b || !c || !(b.cost <= a.cost && b.cost < c.cost)) continue;
    let opt = b;
    for (let d = b.departDay - step; d <= b.departDay + step; d += step / 20) {
      const t = best(d);
      if (t && t.cost < opt.cost) opt = t;
    }
    // Slope: how fast the cost rises either side of the optimum, over the stored half-width.
    const hw = (v.window ?? e.window)?.half_width_d;
    let slope: number | undefined;
    if (hw) {
      const l = best(opt.departDay - hw), r = best(opt.departDay + hw);
      if (l && r) slope = ((l.cost - opt.cost) + (r.cost - opt.cost)) / (2 * hw);
    }
    found.push({ optimum: opt, slope });
  }
  const kept: WindowFound[] = [];
  for (const x of [...found].sort((a, b) => a.optimum.cost - b.optimum.cost)) {
    if (kept.every(y => Math.abs(y.optimum.departDay - x.optimum.departDay) > syn / 2)) kept.push(x);
  }
  out.windows = kept.sort((a, b) => a.optimum.departDay - b.optimum.departDay);
  return out;
}
