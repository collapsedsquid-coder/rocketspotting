// How a drive too weak for an impulsive burn, but not weak next to the Sun's pull, crosses between two
// planets' orbits. The game charges every low-thrust crossing as an Edelbaum spiral (Δv = the difference
// of the circular speeds, time = the burn time, no window); that holds only while the push is tiny next to
// local gravity. Here each crossing is flown numerically, two ways:
//
//   spiral:   thrust along the velocity (or against it, inward) all the time until the orbit's energy
//             matches the target's, then whatever impulsive trim would circularise it, as Δv. Edelbaum's shortcut.
//   arcs φ:   a Hohmann flown with long burns. Burn only within φ of the near point (going out; the far
//             point going in) until the far point reaches the target, coast, then burn within φ of the far
//             point until the near point reaches it; trim the rest. φ = 180° is one long burn at each end
//             (the fastest); a small φ splits each end over several laps, nearer the impulsive Δv but slower.
//
// Units: μ = 1 and the start radius = 1, so the push ε is in units of the Sun's pull at the start orbit and
// speeds in the start's circular speed; ve (the exhaust speed) in the same units, so mass falls as it burns.
// Run: npx tsx scripts/lowthrust-transfer.ts  →  reports/lowthrust-transfer.md and .csv

import { writeFileSync } from 'node:fs';

const TWO_PI = 2 * Math.PI;

interface Run { dv: number; trim: number; time: number; burn: number; laps: number; ok: boolean }

/** Osculating elements (a, e, angle from periapsis) of a planar state, μ = 1. */
function elems(x: number, y: number, vx: number, vy: number) {
  const r = Math.hypot(x, y), v2 = vx * vx + vy * vy, rv = x * vx + y * vy;
  const a = 1 / (2 / r - v2);
  const ex = (v2 - 1 / r) * x - rv * vx, ey = (v2 - 1 / r) * y - rv * vy;
  const e = Math.hypot(ex, ey);
  let nu = Math.atan2(y, x) - Math.atan2(ey, ex);
  nu = ((nu + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI; // -π..π, 0 at periapsis
  return { a, e, nu, rp: a * (1 - e), ra: a * (1 + e) };
}

/** Impulsive cost (Hohmann-style, two burns at the apsides) from an orbit (rp, ra) to circular at R. */
function trimTo(rp: number, ra: number, R: number) {
  const vis = (r: number, a: number) => Math.sqrt(Math.max(0, 2 / r - 1 / a));
  // Burn at whichever apsis is nearer R onto an ellipse touching R, then circularise at R.
  const best = [rp, ra].map(r0 => {
    const a0 = (rp + ra) / 2, a1 = (r0 + R) / 2;
    return Math.abs(vis(r0, a1) - vis(r0, a0)) + Math.abs(Math.sqrt(1 / R) - vis(R, a1));
  });
  return Math.min(...best);
}

/**
 * One crossing from circular r = 1 to circular R. eps: push at the start (in the start's gravity); ve: exhaust
 * speed (Infinity for no mass loss); phi: burn half-arc in radians (null = spiral).
 */
function fly(R: number, eps: number, ve: number, phi: number | null, maxLaps = 60): Run {
  const out = R > 1, sgn = out ? 1 : -1;
  let x = 1, y = 0, vx = 0, vy = 1, t = 0, dv = 0, burn = 0;
  let phase: 'dep' | 'arr' | 'done' = 'dep';
  let lastAng = 0, laps = 0, steps = 0, burning = false;
  const Rlap = Math.max(1, R);
  while (phase !== 'done') {
    const r = Math.hypot(x, y);
    const el = elems(x, y, vx, vy);
    // Phase changes.
    if (phi === null) {
      if (out ? el.a >= R : el.a <= R) phase = 'done';
    } else if (phase === 'dep' && (out ? el.ra >= R : el.rp <= R)) phase = 'arr';
    else if (phase === 'arr' && (out ? el.rp >= R * 0.999 : el.ra <= R * 1.001)) phase = 'done';
    if (phase === 'done') break;
    // Burning? A burn is centred on its apsis: it starts half its length before (as far as the impulsive
    // Δv left at that apsis would take at the present push), or φ before if that's less, and runs until
    // φ past or the target is met. Near circular, the near point is wherever the ship is: burn at once.
    let on: boolean;
    if (phi === null) on = true;
    else {
      const atPeri = (phase === 'dep') === out; // outward: depart at the near point, arrive at the far; inward the reverse
      const theta = atPeri ? el.nu : (el.nu >= 0 ? el.nu - Math.PI : el.nu + Math.PI); // signed angle from the apsis, - before
      if (phase === 'dep' && el.e < 1e-3) on = true;
      else if (burning) on = theta <= phi && theta > -Math.PI / 2;
      else {
        const rA = atPeri ? el.rp : el.ra, vA = Math.sqrt(Math.max(0, 2 / rA - 1 / el.a));
        const need = phase === 'dep' ? Math.abs(Math.sqrt(2 / rA - 2 / (rA + R)) - vA) : Math.abs(Math.sqrt(1 / R) - vA);
        const m0 = ve === Infinity ? 1 : Math.exp(-dv / ve);
        const halfArc = 0.5 * (need / (eps / m0)) * (Math.sqrt(el.a * (1 - el.e * el.e)) / (rA * rA)); // half the burn time × the angular rate there
        on = theta < 0 && theta >= -Math.min(phi, halfArc);
      }
    }
    burning = on;
    // Step: a fixed fraction of the local orbit time; finer while burning.
    const dt = (on ? 2e-4 : 1e-3) * TWO_PI * r ** 1.5;
    const m = ve === Infinity ? 1 : Math.exp(-dv / ve);
    const acc = on ? (eps / m) * sgn : 0;
    // RK4, unrolled (no arrays: this runs millions of times).
    const fx = (px: number, py: number, qx: number, qy: number) => {
      const rr = Math.sqrt(px * px + py * py), k = -1 / (rr * rr * rr), v = Math.sqrt(qx * qx + qy * qy), c = acc / v;
      return [k * px + c * qx, k * py + c * qy];
    };
    const [a1x, a1y] = fx(x, y, vx, vy);
    const x2 = x + dt / 2 * vx, y2 = y + dt / 2 * vy, u2 = vx + dt / 2 * a1x, w2 = vy + dt / 2 * a1y;
    const [a2x, a2y] = fx(x2, y2, u2, w2);
    const x3 = x + dt / 2 * u2, y3 = y + dt / 2 * w2, u3 = vx + dt / 2 * a2x, w3 = vy + dt / 2 * a2y;
    const [a3x, a3y] = fx(x3, y3, u3, w3);
    const x4 = x + dt * u3, y4 = y + dt * w3, u4 = vx + dt * a3x, w4 = vy + dt * a3y;
    const [a4x, a4y] = fx(x4, y4, u4, w4);
    x += dt / 6 * (vx + 2 * u2 + 2 * u3 + u4); y += dt / 6 * (vy + 2 * w2 + 2 * w3 + w4);
    vx += dt / 6 * (a1x + 2 * a2x + 2 * a3x + a4x); vy += dt / 6 * (a1y + 2 * a2y + 2 * a3y + a4y);
    const vNow = Math.hypot(vx, vy), rNow = Math.hypot(x, y);
    if (!(vNow > 1e-3) || rNow < 0.05 * Math.min(1, R) || rNow > 20 * Math.max(1, R)) return { dv, trim: 0, time: t, burn, laps, ok: false }; // stalled, plunged or thrown out
    if (++steps > 3e6) return { dv, trim: 0, time: t, burn, laps, ok: false };
    t += dt;
    if (on) { dv += Math.abs(acc) * dt; burn += dt; }
    const ang = Math.atan2(y, x);
    if (lastAng < 0 && ang >= 0) laps++;
    lastAng = ang;
    if (laps > maxLaps * Rlap ** 0) return { dv, trim: 0, time: t, burn, laps, ok: false };
  }
  const el = elems(x, y, vx, vy);
  const trim = trimTo(el.rp, el.ra, R);
  return { dv: dv + trim, trim, time: t, burn, laps, ok: true };
}

// ---- the sweep ----

const AU = 1.495978707e8, muS = 1.32712440018e11;
const pairs = [
  { name: 'Earth → Mars', r1: 1.0, r2: 1.524 },
  { name: 'Earth → Jupiter', r1: 1.0, r2: 5.203 },
  { name: 'Jupiter → Earth', r1: 5.203, r2: 1.0 },
  { name: 'Mars → Ceres', r1: 1.524, r2: 2.766 },
];
const VE_KMS = 5000 * 9.80665e-3; // the Isambard's main mode, 5,000 s
const pushes_mm = process.env.PUSH ? process.env.PUSH.split(',').map(Number) : [0.03, 0.1, 0.3, 1, 2, 3.5, 6]; // mm/s² at the start mass
const phis = [180, 60, 30, 15];

const lines: string[] = [];
const csv: string[] = ['pair,push_mm_s2,eps,strategy,trim_kms,dv_kms,hohmann_kms,edelbaum_kms,dv_vs_hohmann,time_d,hohmann_d,time_vs_hohmann,burn_d,laps,ok'];
const say = (s = '') => { console.log(s); lines.push(s); };

say('# Low-thrust crossings between planets: flown against the shortcuts');
say('');
say(`Each crossing flown numerically (planar, circular orbits, the Sun only), from a circular orbit at the first planet's distance (escaped, no excess speed) to one at the second's. Exhaust speed ${VE_KMS.toFixed(1)} km/s (5,000 s, the Isambard's main mode), so the push grows as propellant burns. "Push" is at the start mass; ε is that push over the Sun's pull at the start orbit. Spiral = thrust along the velocity all the way (what Edelbaum's shortcut assumes); arcs φ = the two burns of a Hohmann flown with long burns, each centred on its apsis and cut off φ either side of it (so a burn longer than 2φ is split over several laps); 180° means one burn at each end, however long. Δv includes any impulsive trim left to circularise.`);
say('');

for (const p of pairs.filter(q => !process.env.PAIR || q.name.includes(process.env.PAIR))) {
  const v1 = Math.sqrt(muS / (p.r1 * AU)), g1 = muS / (p.r1 * AU) ** 2 * 1e6; // km/s, mm/s²
  const T1 = TWO_PI * Math.sqrt((p.r1 * AU) ** 3 / muS) / 86400; // days per radian-unit time × 2π
  const tUnit = T1 / TWO_PI;
  const R = p.r2 / p.r1;
  const aT = (1 + R) / 2, hoh = Math.abs(Math.sqrt(2 - 1 / aT) - 1) + Math.abs(Math.sqrt(1 / R) - Math.sqrt((2 / R - 1 / aT)));
  const hohKms = hoh * v1, hohD = Math.PI * Math.sqrt(aT ** 3) * tUnit;
  const edel = Math.abs(1 - Math.sqrt(1 / R)) * v1;
  say(`## ${p.name}`);
  say('');
  say(`Sun's pull at the start ${g1.toFixed(2)} mm/s². Hohmann ${hohKms.toFixed(2)} km/s, ${Math.round(hohD)} d. Edelbaum ${edel.toFixed(2)} km/s.`);
  say('');
  say('| Push (mm/s²) | ε | Way | Δv (km/s) | × Hohmann | Time (d) | × Hohmann | Burning (d) | Laps | Trim (km/s) |');
  say('|---|---|---|---|---|---|---|---|---|---|');
  for (const a of pushes_mm) {
    const eps = a / g1;
    const ve = VE_KMS / v1;
    const rows: { way: string; r: Run }[] = [{ way: 'spiral', r: fly(R, eps, ve, null) }];
    for (const ph of phis) { const t0 = performance.now(); rows.push({ way: `arcs ${ph}°`, r: fly(R, eps, ve, ph * Math.PI / 180) }); if (process.env.TIMING) console.error(p.name, a, ph, Math.round(performance.now() - t0), 'ms'); }
    for (const { way, r } of rows) {
      const dvK = r.dv * v1, tD = r.time * tUnit, bD = r.burn * tUnit;
      say(`| ${a} | ${eps.toFixed(2)} | ${way}${r.ok ? '' : ' (gave up)'} | ${dvK.toFixed(2)} | ${(dvK / hohKms).toFixed(2)} | ${Math.round(tD)} | ${(tD / hohD).toFixed(2)} | ${Math.round(bD)} | ${r.laps} | ${(r.trim * v1).toFixed(2)} |`);
      csv.push([p.name, a, eps.toFixed(4), way, (r.trim * v1).toFixed(3), dvK.toFixed(3), hohKms.toFixed(3), edel.toFixed(3), (dvK / hohKms).toFixed(3), tD.toFixed(1), hohD.toFixed(1), (tD / hohD).toFixed(3), bD.toFixed(1), r.laps, r.ok].join(','));
    }
  }
  say('');
}

writeFileSync('reports/lowthrust-transfer.md', lines.join('\n') + '\n');
writeFileSync('reports/lowthrust-transfer.csv', csv.join('\n') + '\n');
