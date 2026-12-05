import { DESIGN_TWR, landingMargin, withLosses } from './surface';
import type { Body, Edge, Id, Variant, World, WorldNode } from '../data/schema';

// Level 1: circular, coplanar orbits, as a calculator. Not yet a PhysicsModel: the planner still flies
// level 0's stored numbers. This works out what those numbers "should" be from the orbits, with
// patched conics (one body's gravity at a time), so the two can be compared.
//
// What it does: Hohmann transfers between circular orbits, synodic periods, escapes and captures
// from and to circular parking orbits in one burn (so the Oberth effect is in), ideal landings and
// ascents (no atmosphere, no gravity losses, no rotation), low-thrust spirals (Edelbaum: the
// difference of circular speeds), and rough Lagrange-point stand-ins: L1/L2 as rest at the edge of
// the moon's pull (the Hill radius), or, seen from the planet, a point co-rotating with the moon just
// inside or outside its orbit; L3/L4/L5 as a place on the moon's orbit, reached by drifting along it.
// Real three-body routes (low-energy ones above all) are cheaper: where a stored edge has better
// figures, the leg planner takes it.

export const AU_KM = 149597870.7;
const DAY_S = 86400;
const MONTH_D = 29.53; // synodic month, for L4/L5 drift

/** Physical constants the world file doesn't hold yet: GM (km³/s²) and mean radius (km). */
export const PHYS: Record<Id, { mu: number; radius_km: number }> = {
  sun: { mu: 1.32712440018e11, radius_km: 695700 },
  earth: { mu: 398600.4, radius_km: 6371 },
  luna: { mu: 4902.8, radius_km: 1737.4 },
  venus: { mu: 324859, radius_km: 6051.8 },
  mercury: { mu: 22031.8, radius_km: 2439.7 },
  mars: { mu: 42828.4, radius_km: 3389.5 },
  phobos: { mu: 7.087e-4, radius_km: 11.1 },
  deimos: { mu: 9.6e-5, radius_km: 6.2 },
  psyche: { mu: 1.53, radius_km: 113 },
  ryugu: { mu: 3.0e-8, radius_km: 0.45 }, // 4.5e11 kg (Hayabusa2)
  jupiter: { mu: 1.26686534e8, radius_km: 71492 },
  saturn: { mu: 3.7931187e7, radius_km: 60268 },
  iapetus: { mu: 120.5, radius_km: 734.5 },
  europa: { mu: 3202.7, radius_km: 1560.8 },
  callisto: { mu: 7179.3, radius_km: 2410.3 },
  io: { mu: 5959.9, radius_km: 1821.6 },
  ganymede: { mu: 9887.8, radius_km: 2634.1 },
  mimas: { mu: 2.503, radius_km: 198.2 },
  enceladus: { mu: 7.211, radius_km: 252.1 },
  tethys: { mu: 41.21, radius_km: 531.1 },
  dione: { mu: 73.11, radius_km: 561.4 },
  rhea: { mu: 153.94, radius_km: 763.8 },
  titan: { mu: 8978.1, radius_km: 2574.7 },
  thebe: { mu: 0.0287, radius_km: 49.3 },
  himalia: { mu: 0.28, radius_km: 69.8 },
  elara: { mu: 0.058, radius_km: 43 },
  janus: { mu: 0.1263, radius_km: 89.5 },
  epimetheus: { mu: 0.0351, radius_km: 58.1 },
  hyperion: { mu: 0.3727, radius_km: 135 },
  phoebe: { mu: 0.5532, radius_km: 106.5 },
  uranus: { mu: 5.793939e6, radius_km: 25559 },
  titania: { mu: 228.2, radius_km: 788.9 },
  miranda: { mu: 4.4, radius_km: 235.8 },
  ariel: { mu: 83.5, radius_km: 578.9 },
  umbriel: { mu: 85.1, radius_km: 584.7 },
  oberon: { mu: 205.3, radius_km: 761.4 },
  puck: { mu: 0.13, radius_km: 81 },
  neptune: { mu: 6.836529e6, radius_km: 24622 },
  triton: { mu: 1427.6, radius_km: 1353.4 },
  proteus: { mu: 2.9, radius_km: 210 },
  nereid: { mu: 2.06, radius_km: 170 },
  // Main-belt asteroids and Pluto: GM from JPL's small-body database where it has one, else from mass estimates.
  ceres: { mu: 62.6284, radius_km: 469.7 },
  vesta: { mu: 17.2883, radius_km: 261.4 },
  pallas: { mu: 13.63, radius_km: 256.5 },
  hygiea: { mu: 7.0, radius_km: 203.6 },
  juno: { mu: 1.78, radius_km: 123.3 },
  hebe: { mu: 0.85, radius_km: 92.6 },
  lutetia: { mu: 0.1134, radius_km: 49 },
  themis: { mu: 0.4, radius_km: 99 },
  pluto: { mu: 869.6, radius_km: 1188.3 },
  charon: { mu: 106.1, radius_km: 606 },
};

/** Assumed altitudes (km) of the parking orbits that orbit nodes stand for. */
export const PARKING_ALT_KM: Record<Id, number> = {
  leo: 400, llo: 100, venus_orbit: 300, mercury_orbit: 200, mars_orbit: 300, phobos_orbit: 3, deimos_orbit: 5, europa_orbit: 100, callisto_orbit: 100,
  io_orbit: 100, ganymede_orbit: 100, mimas_orbit: 20, enceladus_orbit: 20, tethys_orbit: 50, dione_orbit: 50, rhea_orbit: 50, titan_orbit: 1500,
  thebe_orbit: 10, himalia_orbit: 20, elara_orbit: 10, janus_orbit: 20, epimetheus_orbit: 10, hyperion_orbit: 20, phoebe_orbit: 20, iapetus_orbit: 100, psyche_orbit: 100, ryugu_orbit: 1, saturn_orbit: 1000,
  jupiter_low_orbit: 5000, uranus_orbit: 1000, titania_orbit: 100, miranda_orbit: 50, ariel_orbit: 100, umbriel_orbit: 100, oberon_orbit: 100, puck_orbit: 10,
  neptune_orbit: 1000, triton_orbit: 100, proteus_orbit: 20, nereid_orbit: 20,
  ceres_orbit: 100, vesta_orbit: 100, pallas_orbit: 100, hygiea_orbit: 100, juno_orbit: 50, hebe_orbit: 50, lutetia_orbit: 20, themis_orbit: 20, pluto_orbit: 100, charon_orbit: 50,
};

// ---------- the formulas ----------

export const vCirc = (mu: number, r: number) => Math.sqrt(mu / r);
/** Speed at radius r on an orbit with semi-major axis a (vis-viva). */
export const visViva = (mu: number, r: number, a: number) => Math.sqrt(mu * (2 / r - 1 / a));

/** Hohmann transfer between circular orbits r1 → r2: the two burns (the speed changes, or the
 *  excess speeds when the orbits are a body's), and the time of flight in days. */
export function hohmann(mu: number, r1: number, r2: number) {
  const a = (r1 + r2) / 2;
  return {
    dv1: Math.abs(visViva(mu, r1, a) - vCirc(mu, r1)),
    dv2: Math.abs(vCirc(mu, r2) - visViva(mu, r2, a)),
    time_d: (Math.PI * Math.sqrt(a ** 3 / mu)) / DAY_S,
  };
}

/** Days between repeats of the same alignment of two orbits. */
export const synodic = (p1: number, p2: number) => 1 / Math.abs(1 / p1 - 1 / p2);

/** One burn from a circular orbit of radius r to leave with excess speed vinf (or the reverse,
 *  arriving with vinf and capturing into it). The burn is deep in the well: Oberth. */
export const escapeDv = (mu: number, r: number, vinf: number) => Math.sqrt(vinf ** 2 + 2 * mu / r) - vCirc(mu, r);

/** From excess speed vinf to standing on a surface of radius R (or the reverse): no atmosphere, no losses. */
export const surfaceDv = (mu: number, R: number, vinf: number) => Math.sqrt(vinf ** 2 + 2 * mu / R);

/** From a circular orbit of radius r down to the surface (or up): a Hohmann descent and a stop. */
export function landingDv(mu: number, r: number, R: number) {
  const a = (r + R) / 2;
  return (vCirc(mu, r) - visViva(mu, r, a)) + visViva(mu, R, a);
}

/** From the surface up to rest at distance d (or falling from rest at d), ignoring everything else. */
export const fallDv = (mu: number, R: number, d: number) => Math.sqrt(2 * mu * (1 / R - 1 / d));

/** Edelbaum's approximation for a slow (low-thrust) spiral between circular orbits with circular
 *  speeds v1 and v2 and a plane change of di radians: the Δv, in the same units as v. */
export const edelbaumDv = (v1: number, v2: number, di = 0) => Math.sqrt(v1 * v1 + v2 * v2 - 2 * v1 * v2 * Math.cos((Math.PI / 2) * di));

/** The best fraction of a flat sail's push that can be turned along the orbit, to spiral in or out:
 *  cos²α·sinα at α ≈ 35°. */
export const SAIL_TANGENTIAL = 2 / (3 * Math.sqrt(3));

/** Days for a sail to spiral between circular heliocentric orbits r1 and r2 (km), with characteristic
 *  acceleration aC (mm/s², facing the Sun at 1 AU; it falls with 1/r²). Along a slow spiral the speed is
 *  always circular, v = √(μ/r), so the push at r is k·aC·(AU/r)² = k·aC·AU²·v⁴/μ², and integrating
 *  dv over it gives t = μ²/(3·k·aC·AU²) · |v2⁻³ − v1⁻³|. */
export function sailSpiralDays(r1: number, r2: number, aC_mm_s2: number) {
  const m = PHYS.sun.mu, a = aC_mm_s2 * 1e-6; // km/s²
  const v1 = vCirc(m, r1), v2 = vCirc(m, r2);
  return (m * m / (3 * SAIL_TANGENTIAL * a * AU_KM * AU_KM)) * Math.abs(v2 ** -3 - v1 ** -3) / DAY_S;
}

/** Days for a constant-thrust drive (thrust in kN, Isp in s, starting mass in t) to deliver dv km/s. */
export function lowThrustDays(dv_kms: number, thrust_kn: number, isp_s: number, mass_t: number) {
  const ve = isp_s * 9.80665e-3; // km/s
  const burnt = mass_t * (1 - Math.exp(-dv_kms / ve)); // t
  return (burnt * 1000 * ve * 1000) / (thrust_kn * 1000) / DAY_S;
}

/** The Hill radius of a body of GM mu orbiting at a around a parent of GM muP: roughly where L1 and L2 are. */
export const hillRadius = (a: number, mu: number, muP: number) => a * Math.cbrt(mu / (3 * muP));

/** L4/L5 drift: an along-track speed change dv (km/s) to a body at orbital speed v shifts its
 *  period by 3·dv/v, so drifting 60° takes about v/(18·dv) orbits. Returns the dv for a trip of
 *  `months` (and the same has to be cancelled on arrival). */
export const coOrbitalDriftDv = (v: number, months: number) => v / (18 * months);

// ---------- places in the world ----------

const mu = (id: Id) => PHYS[id]?.mu;
const radius = (id: Id) => PHYS[id]?.radius_km;

/** A body's orbit radius (km) around its parent, from the world file. */
export function orbitRadiusKm(b: Body): number | undefined {
  const p = b.position as { orbit_au?: number; orbit_km?: number } | undefined;
  return p?.orbit_au !== undefined ? p.orbit_au * AU_KM : p?.orbit_km;
}
const periodD = (b: Body) => (b.position as { period_d?: number } | undefined)?.period_d;

export type Where =
  | { kind: 'park'; body: Body; r: number }
  | { kind: 'surface'; body: Body; r: number }
  | { kind: 'float'; body: Body; r: number } // a float zone: the level in a deep atmosphere a balloon rides at
  | { kind: 'l12'; body: Body; d: number; point: 1 | 2 }
  | { kind: 'l45'; body: Body; point: 3 | 4 | 5 } // on the body's own orbit: ahead, behind, or opposite
  | { kind: 'ellipse'; body: Body; rp: number; ra: number }
  | { kind: 'unknown'; body?: Body; why: string };

/**
 * Float zones: the level a balloon city or a skimmer's base rides at in a deep atmosphere. For the giant
 * planets that's the 1-bar level, which is what their radii are measured to; for Venus it's 52 km up,
 * where the air is at 1 bar and about room temperature. rot_kms is what the air there carries a craft
 * round at, eastward: the planet's spin at the equator for the giants, the super-rotating winds for Venus
 * (the planet itself turns once in 243 days, backwards). A climb to orbit starts with that much.
 */
export const FLOAT_ZONES: Record<Id, { alt_km: number; rot_kms: number }> = {
  venus: { alt_km: 52, rot_kms: 0.1 },
  jupiter: { alt_km: 0, rot_kms: 2 * Math.PI * 71492 / (9.925 * 3600) },
  saturn: { alt_km: 0, rot_kms: 2 * Math.PI * 60268 / (10.56 * 3600) },
  uranus: { alt_km: 0, rot_kms: 2 * Math.PI * 25559 / (17.24 * 3600) },
  neptune: { alt_km: 0, rot_kms: 2 * Math.PI * 24622 / (16.11 * 3600) },
};
/** The radius (km) of a body's float zone, if it has one. */
export const floatRadius = (bodyId: Id) => FLOAT_ZONES[bodyId] && PHYS[bodyId] ? PHYS[bodyId].radius_km + FLOAT_ZONES[bodyId].alt_km : undefined;

export function where(w: World, nodeId: Id): Where {
  const n: WorldNode | undefined = w.nodes.find(x => x.id === nodeId);
  const body = n ? w.bodies.find(b => b.id === n.body) : undefined;
  if (!n || !body) return { kind: 'unknown', why: `unknown node ${nodeId}` };
  if (!PHYS[body.id]) return { kind: 'unknown', body, why: `no constants for ${body.id}` };
  if (n.notional) return { kind: 'unknown', body, why: `${n.name ?? n.id} is notional: not a place` };
  if (n.kind === 'surface') return { kind: 'surface', body, r: radius(body.id)! };
  if (PARKING_ALT_KM[n.id] !== undefined) return { kind: 'park', body, r: radius(body.id)! + PARKING_ALT_KM[n.id] };
  const lp = n.kind === 'lpoint' ? /_l([1-5])$/.exec(n.id) : null;
  if (lp) {
    const k = Number(lp[1]);
    if (k >= 3) return { kind: 'l45', body, point: k as 3 | 4 | 5 };
    const parent = body.parent ? w.bodies.find(b => b.id === body.parent) : undefined;
    const a = orbitRadiusKm(body);
    if (!parent || !a || !mu(parent.id)) return { kind: 'unknown', body, why: 'L-point without a parent orbit' };
    return { kind: 'l12', body, d: hillRadius(a, mu(body.id)!, mu(parent.id)!), point: k as 1 | 2 };
  }
  // A circular orbit given by its shape (GEO) is a parking orbit like any other.
  if (n.orbit_km && Math.abs(n.orbit_km.apoapsis - n.orbit_km.periapsis) < 1) return { kind: 'park', body, r: n.orbit_km.periapsis };
  if (n.orbit_km) return { kind: 'ellipse', body, rp: n.orbit_km.periapsis, ra: n.orbit_km.apoapsis };
  if (n.kind === 'atmosphere') {
    const r = floatRadius(body.id);
    return r ? { kind: 'float', body, r } : { kind: 'unknown', body, why: 'atmospheric node: not modelled' };
  }
  return { kind: 'unknown', body, why: `${n.id}: orbit shape not in the data (an elliptical or loose orbit)` };
}

/** The planet (a child of the Sun) a body belongs to: itself, or its parent for a moon. */
export function planetOf(w: World, b: Body): Body | undefined {
  let x: Body | undefined = b;
  while (x && x.parent && x.parent !== 'sun') x = w.bodies.find(y => y.id === x!.parent);
  return x;
}

/** The burn at a place to leave (or arrive) with excess speed vinf relative to the place's body. */
export function atBody(p: Where, vinf: number): number | null {
  if (p.kind === 'park') return escapeDv(mu(p.body.id)!, p.r, vinf);
  if (p.kind === 'surface') return withLosses(surfaceDv(mu(p.body.id)!, p.r, vinf)); // straight up or down, with losses
  if (p.kind === 'l12' || p.kind === 'l45') return vinf; // already at the edge of the body's reach
  if (p.kind === 'ellipse') { const m = mu(p.body.id)!; return Math.sqrt(vinf ** 2 + 2 * m / p.rp) - visViva(m, p.rp, (p.rp + p.ra) / 2); }
  return null;
}

/** The burn at a place to leave (or reach) a planet-centric speed matching a transfer: if the place is
 *  on the planet itself, excess speed vinf from the planet; if on a moon, the transfer's speed at the
 *  moon's orbit (vAtMoon, relative to the planet) taken relative to the moon. */
function atPlanet(w: World, p: Where, vinfPlanet: number): { dv: number | null; note?: string } {
  if (p.kind === 'unknown') return { dv: null, note: p.why };
  const planet = planetOf(w, p.body)!;
  if (planet.id === p.body.id) return { dv: atBody(p, vinfPlanet) };
  const rM = orbitRadiusKm(p.body)!;
  const muP = mu(planet.id)!;
  const vAt = Math.sqrt(vinfPlanet ** 2 + 2 * muP / rM); // falling in from (or climbing out to) infinity
  const vrel = Math.abs(vAt - vCirc(muP, rM));
  return { dv: atBody(p, vrel), note: `burn at ${p.body.id}'s distance, not at periapsis (no Oberth from ${planet.id})` };
}

// ---------- an edge ----------

export interface L1Estimate {
  edge: Id;
  variant: Id;
  method: string;
  departure_kms?: number;
  arrival_kms?: number;
  dv_kms?: number; // total
  time_d?: number;
  period_d?: number; // synodic period: how often windows repeat
  notes: string[];
  unsupported?: string;
}

export function estimate(w: World, e: Edge, v: Variant, opts: { sailAccel_mm_s2?: number } = {}): L1Estimate {
  const out: L1Estimate = { edge: e.id, variant: v.id, method: '', notes: [] };
  const no = (why: string) => ({ ...out, unsupported: why });
  const A = where(w, e.from), B = where(w, e.to);
  const sail = e.kind === 'interplanetary' && v.window === null;
  if (w.nodes.some(n => (n.id === e.from || n.id === e.to) && n.pass_through)) return no('to or from an orbit trains pass through: the Oberth calculator checks it');

  if (e.kind === 'interplanetary') {
    if (!A.body) return no((A as { why: string }).why);
    if (!B.body) return no((B as { why: string }).why);
    const pa = planetOf(w, A.body), pb = planetOf(w, B.body);
    if (!pa || !pb) return no('no planets');
    const r1 = orbitRadiusKm(pa), r2 = orbitRadiusKm(pb);
    if (!r1 || !r2) return no('planet orbit radius missing');
    if (sail) {
      // A sail spirals between the planets' orbits: Edelbaum's Δv is the work it does, all of it from
      // sunlight; the time depends on the sail's push per tonne, which the caller supplies.
      out.method = 'solar sail spiral (Edelbaum, circular to circular)';
      out.dv_kms = Math.abs(vCirc(PHYS.sun.mu, r1) - vCirc(PHYS.sun.mu, r2));
      out.notes.push(`all ${out.dv_kms.toFixed(1)} km/s from sunlight, none from propellant`);
      if (opts.sailAccel_mm_s2) out.time_d = sailSpiralDays(r1, r2, opts.sailAccel_mm_s2);
      if (opts.sailAccel_mm_s2) out.notes.push(`at ${opts.sailAccel_mm_s2.toFixed(2)} mm/s² at 1 AU`);
      out.notes.push('heliocentric part only: leaving and arriving at a planet are extra (a tug, or a slow spiral)');
      return out;
    }
    const h = hohmann(PHYS.sun.mu, r1, r2);
    // A variant much faster than Hohmann needs a Lambert solver (a transfer of a given time); for now,
    // give the Hohmann figures as a floor and leave it unmodelled.
    if (v.time_d < h.time_d * 0.9) {
      const dep = atPlanet(w, A, h.dv1).dv, arr = v.flyby ? 0 : atPlanet(w, B, h.dv2).dv;
      const floor = dep !== null && arr !== null ? `; the Hohmann floor is ${dep.toFixed(2)} + ${arr.toFixed(2)} km/s in ${Math.round(h.time_d)} d` : '';
      return no(`faster than Hohmann (${v.time_d} d against ${Math.round(h.time_d)} d): needs a Lambert solver${floor}`);
    }
    out.method = 'heliocentric Hohmann, patched conics';
    out.time_d = h.time_d;
    const p1 = periodD(pa), p2 = periodD(pb);
    if (p1 && p2) out.period_d = synodic(p1, p2);
    const dep = atPlanet(w, A, h.dv1);
    out.departure_kms = dep.dv ?? undefined;
    if (dep.note) out.notes.push(`departure: ${dep.note}`);
    if (v.flyby) { out.notes.push('flyby: no arrival burn'); out.arrival_kms = 0; }
    else {
      const arr = atPlanet(w, B, h.dv2);
      out.arrival_kms = arr.dv ?? undefined;
      if (arr.note) out.notes.push(`arrival: ${arr.note}`);
      if (arr.dv === null) out.notes.push(`excess speed at ${pb.id}: ${h.dv2.toFixed(2)} km/s`);
    }
    if (out.departure_kms !== undefined && out.arrival_kms !== undefined) out.dv_kms = out.departure_kms + out.arrival_kms;
    return out;
  }

  // Local edges.
  if (v.engineless) {
    if (A.kind === 'surface' && (B.kind === 'l12')) {
      out.method = 'fall from rest at the Hill radius (ignores the planet)';
      out.departure_kms = fallDv(mu(A.body.id)!, A.r, B.d);
      out.arrival_kms = 0;
      out.dv_kms = out.departure_kms;
      out.notes.push('arrives at rest in this approximation; a real direct throw arrives with some speed to catch');
      return out;
    }
    if (A.kind === 'surface' && B.kind === 'l45') {
      const parent = w.bodies.find(b => b.id === A.body.parent)!;
      const vOrbit = vCirc(mu(parent.id)!, orbitRadiusKm(A.body)!);
      const months = v.time_d / MONTH_D;
      const d = coOrbitalDriftDv(vOrbit, months);
      out.method = `co-orbital drift over ${months.toFixed(1)} months`;
      out.departure_kms = surfaceDv(mu(A.body.id)!, A.r, d);
      out.arrival_kms = d;
      out.dv_kms = out.departure_kms + d;
      out.time_d = v.time_d;
      return out;
    }
    return no('engineless route of a kind not modelled');
  }
  if (A.kind === 'unknown') return no(A.why);
  if (B.kind === 'unknown') return no(B.why);
  const low = v.thrust === 'low';
  if (low) {
    // A slow spiral: in the planet's frame, from one orbit's circular(-equivalent) speed to the other's
    // (energy-based for an ellipse: the circular speed at its semi-major axis), plus a spiral at each
    // moon between its own low orbit and its edge.
    const P = planetOf(w, A.body)!;
    if (planetOf(w, B.body)!.id !== P.id) return no('spiral between planets');
    const muP = mu(P.id)!;
    const side = (p: Exclude<Where, { kind: 'unknown' }>) => {
      if (p.body.id === P.id) {
        if (p.kind === 'park') return { v: vCirc(muP, p.r), moon: 0 };
        if (p.kind === 'ellipse') return { v: vCirc(muP, (p.rp + p.ra) / 2), moon: 0 };
        return null;
      }
      const vM = vCirc(muP, orbitRadiusKm(p.body)!);
      if (p.kind === 'park') return { v: vM, moon: vCirc(mu(p.body.id)!, p.r) };
      if (p.kind === 'l12') return { v: vM, moon: 0 };
      return null;
    };
    const a = side(A), b = side(B);
    if (!a || !b) return no('spiral from or to a place of a kind not modelled');
    out.method = 'low-thrust spiral (Edelbaum; energy-based for an ellipse)';
    out.dv_kms = Math.abs(a.v - b.v) + a.moon + b.moon;
    if (A.kind === 'ellipse' || B.kind === 'ellipse') out.notes.push(`assumes ${A.kind === 'ellipse' ? e.from : e.to} is a ${Math.round((A.kind === 'ellipse' ? A : B as { rp: number }).rp).toLocaleString('en-US')} km by ${Math.round((A.kind === 'ellipse' ? A : B as { ra: number }).ra).toLocaleString('en-US')} km orbit`);
    out.notes.push('spiral time depends on thrust and mass: see the walk');
    return out;
  }

  // Same body: orbit and surface.
  if (A.body.id === B.body.id) {
    const m = mu(A.body.id)!;
    if ((A.kind === 'park' && B.kind === 'surface') || (A.kind === 'surface' && B.kind === 'park')) {
      const r = A.kind === 'park' ? A.r : (B as { r: number }).r, R = A.kind === 'surface' ? A.r : (B as { r: number }).r;
      // The ideal Hohmann climb or descent with gravity and steering losses at a lander's design
      // thrust-to-weight, and a minute's hover to land (src/model/surface.ts).
      const down = B.kind === 'surface', g = m / (R * R) * 1000;
      out.method = `Hohmann ${down ? 'descent' : 'ascent'} with gravity and steering losses at T/W ${DESIGN_TWR}${down ? ', and a minute\'s hover' : ''}`;
      out.dv_kms = withLosses(landingDv(m, r, R)) + (down ? landingMargin(g) : 0);
      if (A.body.atmosphere) out.notes.push('no drag or gravity losses: a real launch through an atmosphere needs much more');
      return out;
    }
    if ((A.kind === 'park' && B.kind === 'float') || (A.kind === 'float' && B.kind === 'park')) {
      const r = A.kind === 'park' ? A.r : (B as { r: number }).r, R = A.kind === 'float' ? A.r : (B as { r: number }).r;
      const z = FLOAT_ZONES[A.body.id];
      if (B.kind === 'float') {
        // Down: lower the orbit's low point into the air, which takes off the rest. A heat shield's job.
        const a = (r + R) / 2;
        out.method = 'deorbit burn into the atmosphere; the air does the braking';
        out.dv_kms = vCirc(m, r) - visViva(m, r, a);
        out.notes.push('needs a heat shield; entry heating and the ride down to the float level not modelled');
      } else {
        // Up: the climb from the float level as from a surface at that radius, with the losses at a
        // lander's design thrust-to-weight, less what the air's eastward motion gives for free.
        out.method = `Hohmann ascent from the float level with gravity and steering losses at T/W ${DESIGN_TWR}, less ${z.rot_kms.toFixed(1)} km/s of the air's eastward motion`;
        out.dv_kms = Math.max(0, withLosses(landingDv(m, r, R)) - z.rot_kms);
        out.notes.push('drag not modelled: a rough floor; a real climb out of a deep atmosphere costs more');
      }
      return out;
    }
    if ((A.kind === 'l12' && B.kind === 'surface') || (A.kind === 'surface' && B.kind === 'l12')) {
      const R = A.kind === 'surface' ? A.r : (B as { r: number }).r, d = A.kind === 'l12' ? A.d : (B as { d: number }).d;
      out.method = `fall from or climb to rest at the Hill radius (ignores the planet), with losses at T/W ${DESIGN_TWR}`;
      out.dv_kms = withLosses(fallDv(m, R, d)) + (B.kind === 'surface' ? landingMargin(m / (R * R) * 1000) : 0);
      return out;
    }
    if (A.kind === 'park' && B.kind === 'park') {
      // Between two circular orbits of the same body (LEO to GEO): a plain Hohmann transfer.
      const h = hohmann(m, A.r, B.r);
      out.method = 'Hohmann between circular orbits, ideal';
      out.dv_kms = h.dv1 + h.dv2; out.time_d = h.time_d;
      return out;
    }
    // Between an orbit of the body and its own L-points: rough, patched-conic stand-ins for three-body
    // routes, a little dear (real routes are cheaper). A stored edge, where there is one, does better.
    const parkEnd = A.kind === 'park' ? A : B.kind === 'park' ? B : undefined;
    const lEnd = A.kind === 'l12' || A.kind === 'l45' ? A : B.kind === 'l12' || B.kind === 'l45' ? B : undefined;
    if (parkEnd && lEnd?.kind === 'l12') {
      // L1/L2: at rest at the edge of the body's pull (the Hill radius), ignoring the planet. A Hohmann
      // transfer out to there, and the burn to stop (or start).
      const a = (parkEnd.r + lEnd.d) / 2, low = Math.abs(visViva(m, parkEnd.r, a) - vCirc(m, parkEnd.r)), high = visViva(m, lEnd.d, a);
      out.method = 'Hohmann out to rest at the Hill radius (ignores the planet), a rough stand-in for a three-body route';
      out.departure_kms = A === parkEnd ? low : high; out.arrival_kms = A === parkEnd ? high : low;
      out.dv_kms = low + high; out.time_d = (Math.PI * Math.sqrt(a ** 3 / m)) / DAY_S;
      out.notes.push('L1/L2 by patched conics: real three-body routes are cheaper');
      return out;
    }
    if (parkEnd && lEnd?.kind === 'l45') {
      // L3/L4/L5: on the body's own orbit round the planet. Escape just barely, then drift along the
      // orbit to the point (over two of the body's orbits), and stop the drift there.
      const parent = w.bodies.find(b => b.id === lEnd.body.parent);
      const rB = orbitRadiusKm(lEnd.body), pB = periodD(lEnd.body);
      if (!parent || !rB || !mu(parent.id) || !pB) return no('an L-point without its body\'s orbit');
      const months = 2, drift = coOrbitalDriftDv(vCirc(mu(parent.id)!, rB), months) * (lEnd.point === 3 ? 3 : 1);
      const esc = escapeDv(m, parkEnd.r, drift);
      out.method = `escape, then drift along ${lEnd.body.id}'s orbit to L${lEnd.point} over two of its orbits`;
      out.departure_kms = A === parkEnd ? esc : drift; out.arrival_kms = A === parkEnd ? drift : esc;
      out.dv_kms = esc + drift; out.time_d = months * pB;
      out.notes.push(`L${lEnd.point} by patched conics: a rough stand-in for a three-body route`);
      return out;
    }
    if (A.kind === 'l12' || B.kind === 'l12' || A.kind === 'l45' || B.kind === 'l45') return no('route to or from an L-point of a kind not modelled, kept as a stored edge');
    // Between an ellipse and another orbit of the same body (a capture ellipse and a circular one, or two ellipses).
    const shape = (p: Where) => p.kind === 'ellipse' ? { rp: p.rp, ra: p.ra } : p.kind === 'park' ? { rp: p.r, ra: p.r } : undefined;
    const sA = shape(A), sB = shape(B);
    if (sA && sB) {
      const hop = ellipseHop(m, sA, sB);
      out.method = 'between orbits of one body: burns at the apsides, ideal (the apsides lined up)';
      out.departure_kms = hop.dep; out.arrival_kms = hop.arr; out.dv_kms = hop.dv; out.time_d = hop.time_d;
      return out;
    }
    return no('between places of this body of a kind not modelled');
  }

  // Different bodies in one planet's system.
  const pa = planetOf(w, A.body)!, pb = planetOf(w, B.body)!;
  if (pa.id !== pb.id) return no('local edge between planets');
  const P = pa, muP = mu(P.id)!;
  if ((A.kind === 'l12' || A.kind === 'l45') && A.body.id === P.id || (B.kind === 'l12' || B.kind === 'l45') && B.body.id === P.id) return no('L-point of the planet');
  // Where each end sits round the planet. A moon's L1/L2 is a point co-rotating with the moon just
  // inside or outside its orbit (by the Hill radius), moving at the moon's angular rate, not at its
  // own circular speed; its L3/L4/L5 is a place on the moon's orbit, moving with it. Patched conics:
  // a rough stand-in for three-body routes (real ones are cheaper); a stored edge does better.
  type Placed = Exclude<Where, { kind: 'unknown' }>;
  const rMoon = (p: Placed) => orbitRadiusKm(p.body)!;
  // An ellipse round the planet (a capture orbit) and a moon. The cheapest of three ways: where the
  // ellipse crosses the moon's orbit, leaving the moon (or arriving) with the excess speed that puts the
  // ship straight on it, no burn at the planet end; or a Hohmann out or in from the moon's orbit to
  // either apsis of the ellipse and a burn there. (A capture ellipse falls nearly straight in where it
  // crosses an inner moon: joining it there is dear, and going out to its high point first is cheap.)
  const ell = [A, B].find(p => p.kind === 'ellipse' && p.body.id === P.id) as Extract<Where, { kind: 'ellipse' }> | undefined;
  const moonEnd = (ell === A ? B : A) as Placed;
  if (ell && moonEnd.body.id !== P.id && moonEnd.kind !== 'l12' && moonEnd.kind !== 'l45') {
    const rm = rMoon(moonEnd), vm = vCirc(muP, rm), aE = (ell.rp + ell.ra) / 2;
    type Way = { atMoon: number; atEll: number; time: number; how: string };
    const ways: Way[] = [];
    if (rm >= ell.rp && rm <= ell.ra) {
      const v = visViva(muP, rm, aE), vt = Math.sqrt(muP * 2 * ell.rp * ell.ra / (ell.rp + ell.ra)) / rm, vr = Math.sqrt(Math.max(0, v * v - vt * vt));
      const b = atBody(moonEnd, Math.hypot(vt - vm, vr));
      if (b !== null) ways.push({ atMoon: b, atEll: 0, time: 1, how: `joining the ellipse where it crosses ${moonEnd.body.id}'s orbit` });
    }
    for (const [rx, name] of [[ell.rp, 'low point'], [ell.ra, 'high point']] as const) {
      const aT = (rm + rx) / 2, b = atBody(moonEnd, Math.abs(visViva(muP, rm, aT) - vm));
      if (b !== null) ways.push({ atMoon: b, atEll: Math.abs(visViva(muP, rx, aE) - visViva(muP, rx, aT)), time: Math.PI * Math.sqrt(aT ** 3 / muP) / DAY_S, how: `by way of the ellipse's ${name}` });
    }
    if (!ways.length) return no('a place along the way is not modelled');
    const wy = ways.reduce((x, y) => (y.atMoon + y.atEll < x.atMoon + x.atEll ? y : x));
    out.method = `onto or off ${P.id}'s ellipse at ${moonEnd.body.id}, patched conics`;
    out.notes.push(wy.how);
    out.time_d = wy.time;
    out.departure_kms = ell === A ? wy.atEll : wy.atMoon; out.arrival_kms = ell === A ? wy.atMoon : wy.atEll; out.dv_kms = wy.atMoon + wy.atEll;
    return out;
  }
  const rOf = (p: Placed) => p.body.id === P.id ? (p as { r: number }).r
    : p.kind === 'l12' ? rMoon(p) + (p.point === 2 ? p.d : -p.d) : rMoon(p);
  const r1 = rOf(A), r2 = rOf(B), a = (r1 + r2) / 2;
  const burn = (p: Placed, r: number): number | null => {
    const vt = visViva(muP, r, a);
    if (p.body.id === P.id) return Math.abs(vt - vCirc(muP, r));
    if (p.kind === 'l12') return Math.abs(vt - vCirc(muP, rMoon(p)) / rMoon(p) * r);
    if (p.kind === 'l45') return Math.abs(vt - vCirc(muP, r));
    return atBody(p, Math.abs(vt - vCirc(muP, rMoon(p))));
  };
  out.method = `Hohmann in ${P.id}'s system, patched conics`;
  out.time_d = (Math.PI * Math.sqrt(a ** 3 / muP)) / DAY_S;
  const dep = burn(A, r1), arr = burn(B, r2);
  if (dep === null || arr === null) return no('a place along the way is not modelled');
  if ([A, B].some(p => p.kind === 'l12' || p.kind === 'l45')) out.notes.push('L-points by patched conics: real three-body routes are cheaper');
  out.departure_kms = dep; out.arrival_kms = arr; out.dv_kms = dep + arr;
  return out;
}

/**
 * Between two orbits of one body, coaxial, either an ellipse (rp, ra) or a circle (rp = ra): two burns
 * at the apsides, the cheaper of changing the far point first or the near point first; one when they
 * share an apsis. Ideal, impulsive; the apsides assumed lined up.
 */
export function ellipseHop(muB: number, e1: { rp: number; ra: number }, e2: { rp: number; ra: number }): { dv: number; dep: number; arr: number; time_d: number } {
  const a = (e: { rp: number; ra: number }) => (e.rp + e.ra) / 2;
  const at = (r: number, e: { rp: number; ra: number }) => visViva(muB, r, a(e));
  const mk = (x: number, y: number) => ({ rp: Math.min(x, y), ra: Math.max(x, y) });
  const half = (e: { rp: number; ra: number }) => Math.PI * Math.sqrt(a(e) ** 3 / muB) / DAY_S;
  // First at e1's apoapsis (set the other end to e2's periapsis), then there; or the other way about.
  const viaA = mk(e2.rp, e1.ra), viaB = mk(e1.rp, e2.ra);
  const A = { dep: Math.abs(at(e1.ra, e1) - at(e1.ra, viaA)), arr: Math.abs(at(e2.rp, viaA) - at(e2.rp, e2)), time_d: half(viaA) };
  const B = { dep: Math.abs(at(e1.rp, e1) - at(e1.rp, viaB)), arr: Math.abs(at(e2.ra, viaB) - at(e2.ra, e2)), time_d: half(viaB) };
  const best = A.dep + A.arr <= B.dep + B.arr ? A : B;
  return { dv: best.dep + best.arr, ...best };
}

/** Every edge variant in the world, estimated. */
export const estimateAll = (w: World): L1Estimate[] => w.edges.flatMap(e => e.variants.map(v => estimate(w, e, v)));

/** The burn at a node to leave (or arrive) with excess speed vinf relative to its planet: for level 2,
 *  which works out the excess speeds from real orbits and reuses level 1 for the planet end. */
export function burnForExcess(w: World, nodeId: Id, vinfPlanet: number): { dv: number | null; note?: string } {
  return atPlanet(w, where(w, nodeId), vinfPlanet);
}

/** The planet (a child of the Sun) a node belongs to. */
export function planetOfNode(w: World, nodeId: Id): Body | undefined {
  const n = w.nodes.find(x => x.id === nodeId);
  const b = n && w.bodies.find(x => x.id === n.body);
  return b && planetOf(w, b);
}
