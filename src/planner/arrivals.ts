/**
 * Arrival options for the leg optimizer: the ways to finish a leg into a planet's system that the
 * surrogate models cover (Science Document), in place of the plain capture burn. Each is a list of
 * pieces, each on its own kind of drive: a burn on an impulsive (high-thrust) drive, a spiral on a
 * traction drive, or nothing of the ship's own (an aerocapture, a coast). The leg's departure and
 * crossing stay as they are; an option replaces only the arrival.
 *
 * Covered (this push): Jupiter's Galilean moons, in low orbit (moon tour; capture burn + spiral; tour +
 * spiral) or at their L1/L2 (capture burn + spiral; tour + spiral, the spirals ending on the moon's orbit), Titan
 * and Iapetus (Titan aerocapture; Titan-aided capture; with a spiral after), and the Earth–Moon system
 * (partial aerocapture to LLO or LEO; the lunar fall; a spiral down to LEO).
 */
import type { ArrivalPiece, ArrivalPlan, Catalog, Id, Mode, World } from '../data/schema';
import { orbitRadiusKm, PARKING_ALT_KM, PHYS } from '../model/l1';
import { spiralDownAt, spiralDuty, spiralToCircle, stretchedSpiral, SPIRAL_MULTIPLE } from '../model/spiral';

/** What an option needs aboard: an impulsive drive, a traction drive, an aeroshell rated for an entry speed. */
export interface Needs { impulsive: boolean; traction: boolean; aeroshellKms?: number }

/** How the course map shows it: a tour's squiggle, a spiral, an aerocapture or perigee pass on the way. */
export interface ArrivalPicture { tour?: boolean; spiral?: 'in' | 'out'; spiralDv?: number; pass?: { node: Id; aero: boolean }; via?: Id }

export interface ArrivalOption extends ArrivalPlan {
  /** Δv of the ship's own drives, by kind; and from outside (the atmosphere, a tour's flybys aside). */
  impulsiveKms: number; tractionKms: number; extKms: number;
  /** Fixed time (tours, coasts); spirals add their own, which depends on the drive. */
  fixedDays: number;
  needs: Needs;
  picture: ArrivalPicture;
  /** The surrogate it comes from, for the tooltip. */
  source: string;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const vEsc = (mu: number, r: number) => Math.sqrt(2 * mu / r);
const vCirc = (mu: number, r: number) => Math.sqrt(mu / r);
const bodyR = (w: World, id: Id) => { const b = w.bodies.find(x => x.id === id); return b ? orbitRadiusKm(b) : undefined; };
const lowR = (body: Id, node: Id) => PHYS[body].radius_km + (PARKING_ALT_KM[node] ?? 100);

function option(id: string, name: string, vinf: number, pieces: ArrivalPiece[], picture: ArrivalPicture, source: string): ArrivalOption {
  const sum = (f: (p: ArrivalPiece) => number) => r2(pieces.reduce((a, p) => a + f(p), 0));
  return {
    option: id, name, vinf_kms: r2(vinf), pieces, picture, source,
    impulsiveKms: sum(p => p.thrust === 'high' ? p.dv_kms : 0), tractionKms: sum(p => p.thrust === 'low' ? p.dv_kms : 0), extKms: sum(p => p.ext_kms ?? 0),
    fixedDays: sum(p => p.days ?? 0),
    needs: { impulsive: pieces.some(p => p.thrust === 'high' && p.dv_kms > 0), traction: pieces.some(p => p.thrust === 'low'), ...(pieces.some(p => p.kind === 'aerocapture') ? { aeroshellKms: Math.max(...pieces.filter(p => p.kind === 'aerocapture').map(p => p.entry_kms ?? 0)) } : {}) },
  };
}

// ---------- Jupiter ----------

/** Escape speed at a tour's capture periapsis (14 Jupiter radii), for shifting tour figures with arrival speed. */
const V_TOUR: Record<Id, number> = { europa: 18.8, ganymede: 15.9, callisto: 15.9 };
/** Tours finished by a burn into low orbit: median Δv and days at 5.5 km/s (Science Document, Approximations). */
const TOUR: Record<Id, Record<number, { dv: number; days: number }>> = {
  europa: { 365: { dv: 4.43, days: 344 }, 730: { dv: 3.54, days: 718 } },
  ganymede: { 365: { dv: 3.54, days: 350 }, 730: { dv: 3.01, days: 635 } },
  callisto: { 365: { dv: 2.83, days: 327 }, 730: { dv: 2.81, days: 529 } },
};
/** Tours handing over to a spiral, a year's budget: medians at 5.76 km/s (reports/tour-spiral.json). */
const TOUR_SPIRAL: Record<Id, { imp: number; trac: number; days: number }> = {
  europa: { imp: 1.58, trac: 2.94, days: 353 }, ganymede: { imp: 1.57, trac: 3.05, days: 336 }, callisto: { imp: 1.57, trac: 2.93, days: 347 },
};
/** A tour leaves an orbit only a little stretched: its spiral's duty taken as at stretch 2. */
const TOUR_END_DUTY = spiralDuty('inward', 2);
const shift = (vinf: number, ref: number, V: number) => Math.sqrt(vinf * vinf + V * V) - Math.sqrt(ref * ref + V * V);

function jupiter(w: World, moon: Id, node: Id, vinf: number): ArrivalOption[] {
  const muJ = PHYS.jupiter.mu, RJ = PHYS.jupiter.radius_km, rM = bodyR(w, moon)!, rLow = lowR(moon, node), name = w.bodies.find(b => b.id === moon)?.name ?? moon;
  // At the moon's L1 or L2 the spiral ends on the moon's orbit, without going down to low orbit; the
  // tours, which end with a burn into low orbit, aren't offered there.
  const lp = /_l([12])$/.exec(node), there = lp ? `${name} L${lp[1]}` : `low ${name} orbit`;
  const out: ArrivalOption[] = [];
  for (const budget of lp ? [] : [365, 730]) {
    const t = TOUR[moon][budget], dv = t.dv + shift(vinf, 5.5, V_TOUR[moon]);
    out.push(option(`tour-${budget}`, `Moon tour (${budget === 365 ? 'a year' : 'two years'})`, vinf,
      [{ kind: 'tour', label: `capture at Jupiter, then a tour of its moons, into low ${name} orbit`, dv_kms: r2(dv), thrust: 'high', days: t.days }],
      { tour: true }, 'moon-tour surrogate: median over five moon arrangements, shifted by the capture burn'));
  }
  // Capture burn straight into a loose orbit, then the spiral: the best of the capture orbits.
  let best = { cap: Infinity, toOrbit: 0, down: 0, stretch: 1 };
  for (const rpN of [6, 10, 14, 20]) for (const raN of [60, 120, 200]) {
    const rp = rpN * RJ, ra = raN * RJ, cap = Math.sqrt(vinf * vinf + 2 * muJ / rp) - Math.sqrt(2 * muJ * ra / (rp * (rp + ra)));
    const toOrbit = spiralToCircle(muJ, rp, ra, rM), down = lp ? 0 : spiralDownAt(PHYS[moon].mu, rLow);
    if (cap + toOrbit + down < best.cap + best.toOrbit + best.down) best = { cap, toOrbit, down, stretch: ra / rp };
  }
  out.push(option('capture-spiral', 'Capture burn, then a spiral', vinf, [
    { kind: 'capture', label: 'capture burn into a loose orbit round Jupiter', dv_kms: r2(best.cap), thrust: 'high' },
    { kind: 'spiral', label: lp ? `spiral to ${name}'s orbit, at ${there}` : `spiral to ${name}'s orbit`, dv_kms: r2(best.toOrbit), thrust: 'low', duty: r2(spiralDuty('inward', best.stretch)) },
    ...(lp ? [] : [{ kind: 'spiral' as const, label: `spiral down into ${there}`, dv_kms: r2(best.down), thrust: 'low' as const, duty: 1 }]),
  ], { spiral: 'in', spiralDv: r2(best.toOrbit + best.down) }, 'stretched-orbit spiral surrogate'));
  // The tour's figures run to low orbit: its spiral's part below the moon's orbit is the spiral down.
  const ts = TOUR_SPIRAL[moon], down = spiralDownAt(PHYS[moon].mu, lowR(moon, `${moon}_orbit`));
  out.push(option('tour-spiral', 'Moon tour (a year), then a spiral', vinf, [
    { kind: 'tour', label: 'capture at Jupiter, then a tour of its moons', dv_kms: r2(ts.imp + shift(vinf, 5.76, 15.9)), thrust: 'high', days: ts.days },
    { kind: 'spiral', label: lp ? `spiral to ${name}'s orbit, at ${there}` : `spiral to ${name}'s orbit`, dv_kms: r2(ts.trac - down), thrust: 'low', duty: r2(TOUR_END_DUTY) },
    ...(lp ? [] : [{ kind: 'spiral' as const, label: `spiral down into ${there}`, dv_kms: r2(down), thrust: 'low' as const, duty: 1 }]),
  ], { tour: true, spiral: 'in', spiralDv: r2(lp ? ts.trac - down : ts.trac) }, 'tours handing over to a spiral (reports/tour-spiral.json), shifted by the capture burn'));
  return out;
}

// ---------- Saturn: Titan ----------

function saturn(w: World, node: Id, vinf: number): ArrivalOption[] {
  const muS = PHYS.saturn.mu, T = PHYS.titan, rT = bodyR(w, 'titan')!, vT = vCirc(muS, rT);
  const uIn = Math.sqrt(vinf * vinf + 2 * muS / rT) - vT, entry = Math.sqrt(uIn * uIn + vEsc(T.mu, T.radius_km + 1000) ** 2);
  const aero = (label: string): ArrivalPiece => ({ kind: 'aerocapture', label, dv_kms: 0, ext_kms: r2(uIn), thrust: 'none', entry_kms: r2(entry), peak_g: r2(0.02 * entry ** 2.5) });
  if (node === 'titan_orbit') {
    const rp = T.radius_km + 300, ra = lowR('titan', node), raise = vCirc(T.mu, ra) - Math.sqrt(T.mu * (2 / ra - 2 / (rp + ra)));
    return [option('titan-aero', 'Aerocapture at Titan', vinf, [aero('aerocapture in Titan\'s atmosphere'), { kind: 'burn', label: 'raise the low point to low Titan orbit', dv_kms: r2(raise), thrust: 'high' }],
      { pass: { node: 'titan_orbit', aero: true } }, 'Titan aerocapture surrogate')];
  }
  const target = w.nodes.find(n => n.id === node)?.body;
  if (!target || !PHYS[target] || !bodyR(w, target)) return [];
  const r = bodyR(w, target)!, a = (rT + r) / 2, name = w.bodies.find(b => b.id === target)?.name ?? target;
  const uLeave = Math.abs(Math.sqrt(muS * (2 / rT - 1 / a)) - vT), uArrive = Math.abs(Math.sqrt(muS * (2 / r - 1 / a)) - vCirc(muS, r));
  const rLow = lowR(target, node), capture = Math.sqrt(uArrive * uArrive + 2 * PHYS[target].mu / rLow) - vCirc(PHYS[target].mu, rLow);
  const coast = Math.PI * Math.sqrt(a ** 3 / muS) / 86400, top = Math.max(0, uLeave - uIn);
  const passPiece = aero('Titan-aided capture: a pass through Titan\'s atmosphere onto a transfer orbit');
  const out = [option('titan-aided', 'Titan-aided capture', vinf, [passPiece, ...(top > 0.005 ? [{ kind: 'burn' as const, label: 'top up leaving Titan', dv_kms: r2(top), thrust: 'high' as const }] : []),
    { kind: 'coast', label: `coast to ${name}`, dv_kms: 0, thrust: 'none', days: r2(coast) }, { kind: 'burn', label: `capture into low ${name} orbit`, dv_kms: r2(capture), thrust: 'high' }],
    { pass: { node: 'titan_orbit', aero: true } }, 'Titan aerocapture surrogate (Titan-aided capture)')];
  // The same pass, then a traction drive: from the transfer orbit to the moon's orbit, and down to low orbit.
  const rp = Math.min(rT, r), ra = Math.max(rT, r), toOrbit = spiralToCircle(muS, rp, ra, r), down = spiralDownAt(PHYS[target].mu, rLow);
  out.push(option('titan-aided-spiral', 'Titan-aided capture, then a spiral', vinf, [passPiece, ...(top > 0.005 ? [{ kind: 'burn' as const, label: 'top up leaving Titan', dv_kms: r2(top), thrust: 'high' as const }] : []),
    { kind: 'spiral', label: `spiral to ${name}'s orbit`, dv_kms: r2(toOrbit), thrust: 'low', duty: r2(spiralDuty(r > rT ? 'outward' : 'inward', ra / rp)) },
    { kind: 'spiral', label: `spiral down into low ${name} orbit`, dv_kms: r2(down), thrust: 'low', duty: 1 }],
    { pass: { node: 'titan_orbit', aero: true }, spiral: r > rT ? 'out' : 'in', spiralDv: r2(toOrbit + down) }, 'Titan aerocapture and stretched-orbit spiral surrogates'));
  return out;
}

// ---------- Earth and the Moon ----------

const R_E = 6378.1, EI = R_E + 120;
/** The exit speed from the pass for an ellipse reaching r_a, and the peak deceleration (ballistic, mid-corridor). */
const exitFor = (ra: number) => Math.sqrt(2 * PHYS.earth.mu / EI - 2 * PHYS.earth.mu / (EI + ra));
const peakG = (entry: number, ra: number) => r2(0.13 * entry * (entry - exitFor(ra)));

function earth(node: Id, vinf: number): ArrivalOption[] {
  const mu = PHYS.earth.mu, entry = Math.sqrt(vinf * vinf + vEsc(mu, EI) ** 2), rMoon = 384400;
  const aero = (ra: number, what: string): ArrivalPiece => ({ kind: 'aerocapture', label: `partial aerocapture in Earth's atmosphere, onto an ellipse ${what}`, dv_kms: 0, ext_kms: r2(entry - exitFor(ra)), thrust: 'none', entry_kms: r2(entry), peak_g: peakG(entry, ra) });
  const loi = (() => { const rp = R_E + 60, u = vCirc(mu, rMoon) - Math.sqrt(mu * (2 / rMoon - 2 / (rp + rMoon))), rL = lowR('luna', 'llo'); return Math.sqrt(u * u + vEsc(PHYS.luna.mu, rL) ** 2) - vCirc(PHYS.luna.mu, rL); })();
  if (node === 'llo') {
    const rp = R_E + 400, fall = Math.sqrt(vinf * vinf + vEsc(mu, rp) ** 2) - Math.sqrt(mu * (2 / rp - 2 / (rp + rMoon)));
    return [
      option('earth-aero-moon', 'Partial aerocapture at Earth', vinf, [aero(rMoon, 'out to the Moon'), { kind: 'coast', label: 'coast to the Moon', dv_kms: 0, thrust: 'none', days: 5 },
        { kind: 'burn', label: 'into low lunar orbit', dv_kms: r2(loi), thrust: 'high' }], { pass: { node: 'leo', aero: true } }, 'partial aerocapture at Earth surrogate'),
      option('lunar-fall', 'Perigee burn onto the lunar fall', vinf, [{ kind: 'capture', label: 'burn at perigee onto the lunar fall (an ellipse out to the Moon)', dv_kms: r2(fall), thrust: 'high' },
        { kind: 'coast', label: 'coast to the Moon', dv_kms: 0, thrust: 'none', days: 5 }, { kind: 'burn', label: 'into low lunar orbit', dv_kms: r2(loi), thrust: 'high' }],
        { pass: { node: 'leo', aero: false } }, 'the lunar fall, run backwards (closed form)'),
    ];
  }
  if (node === 'leo') {
    const rLeo = R_E + PARKING_ALT_KM.leo, low = R_E + 60, ra5 = R_E + 5000, raGeo = R_E + 35786;
    const vA = (rp: number, ra: number) => Math.sqrt(mu * (2 / ra - 2 / (rp + ra))), vP = (rp: number, ra: number) => Math.sqrt(mu * (2 / rp - 2 / (rp + ra)));
    const raise5 = vA(rLeo, ra5) - vA(low, ra5), circ5 = vP(rLeo, ra5) - vCirc(mu, rLeo), raiseG = vA(rLeo, raGeo) - vA(low, raGeo);
    const sp = stretchedSpiral(mu, rLeo, raGeo, 'inward');
    return [
      option('earth-aero-leo', 'Partial aerocapture at Earth', vinf, [aero(ra5, '5,000 km high'), { kind: 'burn', label: 'raise the low point out of the air', dv_kms: r2(raise5), thrust: 'high' },
        { kind: 'burn', label: 'circularise in LEO', dv_kms: r2(circ5), thrust: 'high' }], { pass: { node: 'leo', aero: true } }, 'partial aerocapture at Earth surrogate'),
      option('earth-aero-leo-spiral', 'Partial aerocapture, then a spiral', vinf, [aero(raGeo, 'out to GEO height'), { kind: 'spiral', label: 'raise the low point out of the air', dv_kms: r2(raiseG * SPIRAL_MULTIPLE.outward), thrust: 'low', duty: 0.3 },
        { kind: 'spiral', label: 'spiral down into LEO', dv_kms: r2(sp.dvKms), thrust: 'low', duty: r2(sp.duty) }],
        { pass: { node: 'leo', aero: true }, via: 'geo', spiral: 'in', spiralDv: r2(sp.dvKms) }, 'partial aerocapture at Earth and stretched-orbit spiral surrogates'),
    ];
  }
  return [];
}

/**
 * The arrival options for a leg into node, arriving at its planet with excess speed vinf (km/s). Empty
 * where no surrogate covers the place, or where the leg stays inside one planet's system.
 */
export function arrivalOptions(w: World, node: Id, vinf: number): ArrivalOption[] {
  const body = w.nodes.find(n => n.id === node)?.body;
  if (!body || !Number.isFinite(vinf) || vinf <= 0) return [];
  if (['europa', 'ganymede', 'callisto'].includes(body) && (node === `${body}_orbit` || /_l[12]$/.test(node))) return jupiter(w, body, node, vinf);
  if (body === 'titan' && node === 'titan_orbit') return saturn(w, node, vinf);
  if (w.bodies.find(b => b.id === body)?.parent === 'saturn' && node === `${body}_orbit` && PHYS[body]) return saturn(w, node, vinf);
  if (node === 'llo' || node === 'leo') return earth(node, vinf);
  return [];
}

/** Low-thrust mode kinds a spiral can use (not sails, whose push depends on the Sun). */
export const TRACTION_KINDS = ['ion', 'plasma', 'electrothermal'];
const HIGH = (m: Mode) => !['ion', 'plasma', 'electrothermal', 'sail'].includes(m.kind);

/**
 * What a consist lacks for an option: none (it can fly it), or the missing pieces in words. Without a
 * consist, undefined: the needs are shown as a warning instead.
 */
export function missing(cat: Catalog, o: ArrivalOption, consist?: { mover: Id; cars: { type: Id }[] }): string[] | undefined {
  if (!consist) return undefined;
  const modes = cat.mover_classes.find(m => m.id === consist.mover)?.modes ?? [];
  const out: string[] = [];
  if (o.needs.impulsive && !modes.some(HIGH)) out.push('needs an impulsive (high-thrust) drive');
  if (o.needs.traction && !modes.some(m => TRACTION_KINDS.includes(m.kind))) out.push('needs a traction drive');
  if (o.needs.aeroshellKms !== undefined) {
    const shells = consist.cars.map(c => cat.car_types.find(t => t.id === c.type)).filter(t => t?.kind === 'aeroshell');
    if (!shells.length) out.push(`needs an aeroshell rated for ${o.needs.aeroshellKms.toFixed(1)} km/s`);
    else if (!shells.some(t => (t!.max_entry_kms ?? Infinity) >= o.needs.aeroshellKms!)) out.push(`enters at ${o.needs.aeroshellKms.toFixed(1)} km/s, over the aeroshell's ${Math.max(...shells.map(t => t!.max_entry_kms ?? 0))} km/s rating`);
  }
  return out;
}

/** The needs in words, for when there's no consist: "needs an impulsive drive and a traction drive". */
export function needsText(o: ArrivalOption): string {
  const n = [o.needs.impulsive && 'an impulsive drive', o.needs.traction && 'a traction drive', o.needs.aeroshellKms !== undefined && `an aeroshell rated for ${o.needs.aeroshellKms.toFixed(1)} km/s`].filter(Boolean) as string[];
  return n.length ? `needs ${n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : n[0]}` : '';
}
