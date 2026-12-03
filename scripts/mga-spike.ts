// The flyby experiment: multiple gravity assists on level 2's planetary orbits, checked against
// history (Galileo, 1989) and a standard benchmark (ESA's Cassini1), then a 2087 trip to Jupiter,
// direct and by way of flybys. Run: npx tsx scripts/mga-spike.ts

import { lambert, planetState, julianDay } from '../src/model/l2';
import { PHYS } from '../src/model/l1';
import { lambertAll, planet, search, tripCost, type Body, type End, type Trip } from '../src/model/mga';

const now = () => performance.now();
const f = (x: number, d = 2) => x.toFixed(d);
const date = (jd: number) => { const ms = (jd - 2440587.5) * 86400000; return new Date(ms).toISOString().slice(0, 10); };
const show = (t: Trip) => t.encounters.map((e, i) => `    ${date(e.jd)} ${e.body.padEnd(8)}` + (i === 0 ? ` launch v∞ ${f(e.vinfOut!)} km/s → Δv ${f(e.dv)}`
  : i === t.encounters.length - 1 ? ` arrive v∞ ${f(e.vinfIn!)} km/s → Δv ${f(e.dv)}`
  : ` flyby v∞ ${f(e.vinfIn!)}→${f(e.vinfOut!)}, pass ${Math.round(e.rp! - PHYS[e.body].radius_km).toLocaleString()} km up, Δv ${f(e.dv)}`)
  + (i > 0 && t.legs[i - 1].revs ? ` (leg went round ${t.legs[i - 1].revs}×)` : '')).join('\n');

// ---- Lambert check: the new solver against level 2's on Earth → Mars
{
  const a = planetState('earth', 2460000)!, b = planetState('mars', 2460000 + 250)!;
  const old = lambert(a.r, b.r, 250 * 86400)!, nu = lambertAll(a.r, b.r, 250 * 86400, 0)[0];
  console.log(`Lambert check (Earth → Mars, 250 d): departure speeds ${f(Math.hypot(...old.v1), 5)} vs ${f(Math.hypot(...nu.v1), 5)} km/s`);
  const multi = lambertAll(a.r, b.r, 900 * 86400, 1);
  console.log(`  900 d with up to one revolution: ${multi.length} solutions (${multi.map(m => m.revs).join(', ')} revs)\n`);
}

// ---- Cassini1 (ESA's trajectory benchmark): Earth, Venus, Venus, Earth, Jupiter, Saturn
{
  const seq: Body[] = [planet('earth', 0), planet('venus', 300), planet('venus', 300), planet('earth', 407.1), planet('jupiter', 600000), planet('saturn', 0)];
  const mjd = 2451544.5;
  const bounds = { t0: [mjd - 1000, mjd + 0] as [number, number], tofs: [[30, 400], [100, 470], [30, 400], [400, 2000], [1000, 6000]] as [number, number][] };
  const depart: End = { kind: 'vinf' }, arrive: End = { kind: 'orbit', rp: 108950, e: 0.98 };
  console.log('Cassini1 benchmark (best known about 4.93 km/s; launch v∞ + flyby burns + Saturn capture):');
  for (const maxRevs of [0, 1]) {
    const res: number[] = [];
    let best: ReturnType<typeof search> = null, evals = 0;
    const t0 = now();
    for (const seed of [1, 2, 3, 4]) {
      const r = search(seq, bounds, depart, arrive, { seed, maxRevs, gens: 500 });
      if (!r) continue;
      evals += r.evals; res.push(r.trip.total);
      if (!best || r.trip.total < best.trip.total) best = r;
    }
    console.log(`  up to ${maxRevs} revolution${maxRevs === 1 ? '' : 's'} a leg: best ${f(best!.trip.total, 3)} km/s; 4 runs gave ${res.map(x => f(x, 2)).join(', ')} · ${evals.toLocaleString()} trips costed in ${f((now() - t0) / 1000, 1)} s`);
    if (maxRevs === 0) console.log(show(best!.trip));
  }
  console.log('');
}

// ---- Galileo: launched 1989-10-18, Venus 1990-02-10, Earth 1990-12-08, Earth 1992-12-08, Jupiter 1995-12-07
{
  const seq: Body[] = [planet('earth', 0), planet('venus', 300), planet('earth', 300), planet('earth', 300), planet('jupiter', 0)];
  const jd = ['1989-10-18', '1990-02-10', '1990-12-08', '1992-12-08', '1995-12-07'].map(julianDay);
  const tofs = jd.slice(1).map((d, i) => d - jd[i]);
  const depart: End = { kind: 'vinf' }, arrive: End = { kind: 'vinf' };
  const hist = tripCost(seq, jd[0], tofs, depart, arrive, 1);
  console.log('Galileo (VEEGA), on its real dates (real launch C3 about 17 km²/s², a launch v∞ of about 4.1 km/s):');
  console.log(hist ? show(hist) : '  no solution on those dates');
  const t0 = now();
  const opt = search(seq, { t0: [jd[0] - 40, jd[0] + 40], tofs: tofs.map(t => [t * 0.85, t * 1.15] as [number, number]) }, depart, arrive, { maxRevs: 1, gens: 300 });
  if (opt) { console.log(`  searched near those dates (${f((now() - t0) / 1000, 1)} s): launch v∞ ${f(opt.trip.launchVinf)}, flyby burns ${f(opt.trip.encounters.slice(1, -1).reduce((a, e) => a + e.dv, 0))} km/s, arrival v∞ ${f(opt.trip.arrivalVinf)}`); console.log(show(opt.trip)); }
  const direct = search([planet('earth', 0), planet('jupiter', 0)], { t0: [julianDay('1989-01-01'), julianDay('1991-01-01')], tofs: [[500, 1400]] }, depart, arrive, { gens: 200 });
  if (direct) console.log(`  for comparison, straight to Jupiter in 1989–90: launch v∞ ${f(direct.trip.launchVinf)} km/s (C3 ${f(direct.trip.launchVinf ** 2, 0)}), ${f(direct.trip.legs[0].tofD, 0)} d, launch ${date(direct.trip.encounters[0].jd)}`);
  console.log('');
}

// ---- 2087: LEO to a loose Jupiter capture, direct and by way of flybys
{
  const depart: End = { kind: 'orbit', rp: PHYS.earth.radius_km + 400, e: 0 };
  const arrive: End = { kind: 'orbit', rp: 4 * PHYS.jupiter.radius_km, e: 0.9 };
  const t0b: [number, number] = [julianDay('2087-03-01'), julianDay('2090-03-01')];
  const E = planet('earth', 300), V = planet('venus', 300), M = planet('mars', 300), J = planet('jupiter', 0);
  const seqs: { name: string; seq: Body[]; tofs: [number, number][] }[] = [
    { name: 'Earth → Jupiter', seq: [E, J], tofs: [[400, 1500]] },
    { name: 'Earth → Mars → Jupiter', seq: [E, M, J], tofs: [[100, 500], [300, 1500]] },
    { name: 'Earth → Venus → Earth → Jupiter', seq: [E, V, E, J], tofs: [[80, 300], [100, 700], [400, 1500]] },
    { name: 'Earth → Venus → Earth → Earth → Jupiter', seq: [E, V, E, E, J], tofs: [[80, 300], [100, 700], [350, 800], [400, 1500]] },
    { name: 'Earth → Venus → Venus → Earth → Jupiter', seq: [E, V, V, E, J], tofs: [[80, 300], [200, 500], [50, 400], [400, 1500]] },
  ];
  console.log('2087–2090: LEO (400 km) to a loose Jupiter capture (periapsis 4 Jupiter radii, eccentricity 0.9), launch any time in those three years:');
  for (const s of seqs) {
    const t0 = now();
    let best: ReturnType<typeof search> = null;
    for (const seed of [1, 2, 3]) { const r = search(s.seq, { t0: t0b, tofs: s.tofs }, depart, arrive, { seed, maxRevs: 1, gens: 300 }); if (r && (!best || r.trip.total < best.trip.total)) best = r; }
    if (!best) { console.log(`  ${s.name}: nothing`); continue; }
    const t = best.trip, days = t.legs.reduce((a, l) => a + l.tofD, 0);
    console.log(`  ${s.name}: ${f(t.total)} km/s in all (leaving LEO ${f(t.encounters[0].dv)}, flybys ${f(t.encounters.slice(1, -1).reduce((a, e) => a + e.dv, 0))}, capture ${f(t.encounters[t.encounters.length - 1].dv)}), ${f(days / 365.25, 1)} years · ${f((now() - t0) / 1000, 1)} s`);
    console.log(show(t));
  }
  console.log('');
}

// ---- A lunar flyby on the way out: a rough upper bound
{
  // Leaving Earth for Jupiter at v∞ about 9 km/s, passing the Moon on the way out: how much can the
  // Moon add? At the Moon's distance the ship moves at about √(v∞² + 2μ/r) relative to Earth; the
  // Moon turns its velocity relative to the Moon by at most δ (closest pass 100 km up), and the best
  // the turn can add to the ship's speed is about the Moon's speed × 2 sin(δ/2)-ish, capped by the turn.
  const vinf = 9, rM = 384400, vM = Math.sqrt(PHYS.earth.mu / rM);
  const v = Math.sqrt(vinf * vinf + (2 * PHYS.earth.mu) / rM);
  let gain = 0;
  for (let ang = 0; ang < Math.PI; ang += 0.01) {
    // Moon's velocity at angle `ang` to the ship's: velocity relative to the Moon, then the turn.
    const rel = [v - vM * Math.cos(ang), -vM * Math.sin(ang)], u = Math.hypot(rel[0], rel[1]);
    const d = 2 * Math.asin(1 / (1 + ((PHYS.luna.radius_km + 100) * u * u) / PHYS.luna.mu));
    for (const s of [1, -1]) {
      const c = Math.cos(s * d), sn = Math.sin(s * d);
      const out = [rel[0] * c - rel[1] * sn + vM * Math.cos(ang), rel[0] * sn + rel[1] * c + vM * Math.sin(ang)];
      gain = Math.max(gain, Math.hypot(out[0], out[1]) - v);
    }
  }
  const vinfAfter = Math.sqrt(Math.max(0, (v + gain) ** 2 - (2 * PHYS.earth.mu) / rM));
  const rLeo = PHYS.earth.radius_km + 400, burn = (x: number) => Math.sqrt(x * x + (2 * PHYS.earth.mu) / rLeo);
  // The burn from LEO that gives, after the Moon, the v∞ that a direct departure needs.
  console.log(`Lunar flyby on the way out to Jupiter (rough, best geometry): adds up to ${f(gain * 1000, 0)} m/s at the Moon's distance, v∞ ${f(vinf)} → ${f(vinfAfter)} km/s; leaving LEO that saves about ${f((burn(vinf) - burn(vinf - (vinfAfter - vinf))) * 1000, 0)} m/s, when the Moon is in the right place.`);
}
