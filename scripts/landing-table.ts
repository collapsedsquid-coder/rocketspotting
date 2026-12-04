// What can land on what: every airless moon, dwarf planet and asteroid in the starter world, against
// the movers with a high-thrust drive and their own tank. For each body: surface gravity, escape speed,
// the climb from the surface to a low orbit, and whether "orbiting" it makes sense at all; for each
// mover there, the most it can land and come back up from empty, on one tank.
//
//   npx tsx scripts/landing-table.ts [--out reports/landing-table.md]
//
// The climb: src/model/surface.ts, the ideal climb to the body's low orbit with gravity and steering
// losses at each mover's own thrust-to-weight (at touchdown for the landing, plus the landing margin;
// at liftoff for the climb). Thrust-to-weight on the ground at least 1.2 (the world's min_surface_twr),
// at touchdown loaded and at liftoff. One tank, full at the top, the payload left on the ground.
// Orbiting: a stable orbit lies inside about half the body's Hill radius (where its gravity, not the
// planet's or the Sun's, holds a craft); it must clear the surface. And where escape speed is a few m/s,
// gravity is weaker than the push of sunlight on a craft a few km out, the field is lumpy, and orbits
// are fragile: real missions hover there.
import { readFileSync, writeFileSync } from 'node:fs';
import { PARKING_ALT_KM, PHYS } from '../src/model/l1';
import { DESIGN_TWR, HOVER_S, idealClimb, landingMargin, withLosses } from '../src/model/surface';
import type { Catalog, World } from '../src/data/schema';

const w = JSON.parse(readFileSync('scenarios/starter/world.json', 'utf8')) as World;
const cat = JSON.parse(readFileSync('scenarios/starter/catalog.json', 'utf8')) as Catalog;
const args = process.argv.slice(2), out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
const G0 = 9.80665e-3, AU = 1.495978707e8, TWR = w.rules?.min_surface_twr ?? 1.2;

// The movers: fitted to land (tugs and landers), and the rest (only with a slipway's help).
const FITTED = new Set(['kestrel', 'heron', 'isopod', 'rockhopper']);
const movers = cat.mover_classes.filter(m => !['slug', 'probe'].includes(m.category ?? '')).map(m => ({ m, mode: m.modes.find(x => x.primary) })).filter(x => x.mode?.thrust_kn && x.mode.isp_s && x.mode.tank_t
  && ['chemical', 'nuclear_thermal'].includes(x.mode.kind)).map(x => ({ id: x.m.id, name: x.m.name, dry: x.m.dry_t, tank: x.mode!.tank_t!, ve: x.mode!.isp_s! * G0, thrust: x.mode!.thrust_kn!, fitted: FITTED.has(x.m.id) }));
// Electric drives, by thrust: one row for each thrust, naming every mover with it (lightest dry mass shown).
const electric = [...cat.mover_classes.map(m => ({ m, mode: m.modes.filter(x => ['ion', 'plasma'].includes(x.kind) && x.thrust_kn).sort((a, b) => b.thrust_kn! - a.thrust_kn!)[0] })).filter(x => x.mode)
  .reduce((acc, x) => { const k = `${x.mode!.kind} ${x.mode!.thrust_kn}`; const e = acc.get(k); if (e) { e.names.push(x.m.name ?? x.m.id); e.dry = Math.min(e.dry, x.m.dry_t); } else acc.set(k, { names: [x.m.name ?? x.m.id], dry: x.m.dry_t, thrust: x.mode!.thrust_kn!, kind: x.mode!.kind }); return acc; }, new Map<string, { names: string[]; dry: number; thrust: number; kind: string }>()).values()];

const order = ['earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'sun'];
const bodies = w.bodies.filter(b => (b.kind === 'moon' || b.kind === 'asteroid') && !b.atmosphere && PHYS[b.id])
  .sort((a, b) => order.indexOf(a.kind === 'asteroid' && a.parent === 'sun' && a.id !== 'pluto' ? 'sun' : a.parent === 'sun' ? a.id : a.parent!) - order.indexOf(b.kind === 'asteroid' && b.parent === 'sun' && b.id !== 'pluto' ? 'sun' : b.parent === 'sun' ? b.id : b.parent!)
    || ((a.position as { orbit_km?: number; orbit_au?: number }).orbit_km ?? (a.position as { orbit_au?: number }).orbit_au! * AU) - ((b.position as { orbit_km?: number; orbit_au?: number }).orbit_km ?? (b.position as { orbit_au?: number }).orbit_au! * AU));

type Row = { id: string; name: string; where: string; g: number; vesc: number; climb: number; hill: number; R: number; regime: string; cells: string[] };
const rows: Row[] = bodies.map(b => {
  const { mu, radius_km: R } = PHYS[b.id];
  const pos = b.position as { orbit_km?: number; orbit_au?: number };
  const host = b.parent && b.parent !== 'sun' ? b.parent : 'sun';
  const a = pos.orbit_km ?? (pos.orbit_au ?? 0) * AU;
  const hill = a * Math.cbrt(mu / (3 * PHYS[host].mu));
  const h = PARKING_ALT_KM[b.id === 'luna' ? 'llo' : `${b.id}_orbit`] ?? 100, ideal = idealClimb(mu, R, h);
  const g = mu / R / R * 1000, vesc = Math.sqrt(2 * mu / R), climb = withLosses(ideal, DESIGN_TWR);
  // Orbiting: room for one (half the Hill radius beyond the surface), and gravity worth orbiting in.
  const room = hill / 2 / R;
  const regime = room < 1.5 ? 'no room: close approach' : vesc < 0.02 ? 'too weak: close approach' : room < 2.5 ? 'tight orbit' : 'orbit';
  const cells = movers.map(m => {
    // Can it land P and climb back up empty? The losses at its own thrust-to-weight each way.
    const gk = g, marg = landingMargin(g), ok = (P: number) => {
      const m0 = m.dry + m.tank + P;
      let m1 = m0 / Math.exp((withLosses(ideal, DESIGN_TWR) + marg) / m.ve);
      for (let k = 0; k < 4; k++) m1 = m0 / Math.exp((withLosses(ideal, m.thrust / (m1 * gk)) + marg) / m.ve);
      if (m.thrust / (m1 * gk) < TWR) return 'thrust';
      const mL = m1 - P, twrUp = m.thrust / (mL * gk);
      if (twrUp < TWR) return 'thrust';
      return mL >= m.dry * Math.exp(withLosses(ideal, twrUp) / m.ve) ? 'ok' : 'fuel';
    };
    const empty = ok(0);
    if (empty !== 'ok') return empty === 'thrust' ? 'too heavy to lift off' : 'not on one tank';
    let lo = 0, hi = 1000;
    if (ok(hi) === 'ok') return '1,000+ t';
    for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (ok(mid) === 'ok') lo = mid; else hi = mid; }
    const why = ok(lo + 0.01);
    return `${lo >= 10 ? Math.round(lo) : lo.toFixed(1)} t${why === 'thrust' ? ' (thrust)' : ''}`;
  });
  const where = b.parent === 'sun' ? (b.group === 'kuiper_belt' ? 'Kuiper belt' : b.group === 'near_earth' ? 'near-Earth' : 'main belt') : (w.bodies.find(x => x.id === b.parent)?.name ?? b.parent!);
  return { id: b.id, name: b.name ?? b.id, where, g, vesc, climb, hill, R, regime, cells };
});

const f = (x: number, d = 2) => x.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const speed = (kms: number) => kms < 0.1 ? `${f(kms * 1000, kms < 0.01 ? 2 : 1)} m/s` : `${f(kms)} km/s`;
const lines: string[] = [];
lines.push(`# What can land on what`, '', `Most payload landed from a low orbit and the mover back up empty, on one full tank of its own; T/W at least ${TWR} on the ground. The climb column is at T/W ${DESIGN_TWR}; each mover pays the losses at its own T/W, and a minute's hover (${HOVER_S} s × g) more to land.`, '');
lines.push(`| Body | Around | g (m/s²) | Escape | Climb to orbit | Orbit? | ${movers.map(m => `${m.name}${m.fitted ? '' : '*'}`).join(' | ')} |`);
lines.push(`|${'---|'.repeat(6 + movers.length)}`);
for (const r of rows) lines.push(`| ${r.name} | ${r.where} | ${f(r.g, r.g < 0.01 ? 4 : 2)} | ${speed(r.vesc)} | ${speed(r.climb)} | ${r.regime} | ${r.cells.join(' | ')} |`);
lines.push('', `\\* not fitted to land: only at a slipway. ${movers.map(m => `${m.name}: ${m.dry} t dry, ${m.tank} t tank, ${m.thrust} kN, ${Math.round(m.ve / G0)} s`).join('; ')}.`, '');
lines.push('Electric drives (most mass lifted at T/W 1.2), against their own dry mass:', '');
const tiny = rows.filter(r => r.g < 0.06);
lines.push(`| Drive | ${tiny.map(r => r.name).join(' | ')} |`, `|${'---|'.repeat(1 + tiny.length)}`);
for (const e of electric) lines.push(`| ${e.kind}, ${f(e.thrust * 1000, 1)} N (${e.names.join(', ')}; from ${e.dry} t dry) | ${tiny.map(r => { const t = e.thrust / (TWR * r.g); return `${t >= 1000 ? '1,000+' : t >= 10 ? Math.round(t) : t.toFixed(t < 0.1 ? 3 : 1)} t${t < e.dry ? ' ✗' : ''}`; }).join(' | ')} |`);
lines.push('', 'Hill radius / body radius:', '', rows.map(r => `${r.name} ${f(r.hill / r.R, 1)}`).join(', '));
const md = lines.join('\n') + '\n';
if (out) writeFileSync(out, md);
console.log(md);
