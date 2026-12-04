// What can land on what: every airless moon, dwarf planet and asteroid in the starter world, against
// the movers with a high-thrust drive and their own tank. For each body: surface gravity, escape speed,
// the climb from the surface to a low orbit, and whether "orbiting" it makes sense at all; for each
// mover there, the most it can land and come back up from empty, on one tank.
//
//   npx tsx scripts/landing-table.ts [--out reports/landing-table.md]
//
// The climb: about 1.1 × the circular speed at the surface, the ratio the Moon's 1.9 km/s gives (gravity
// and steering losses at a thrust-to-weight of a few; the stored routes are the game's own figures).
// Thrust-to-weight on the ground at least 1.2 (the world's min_surface_twr), at touchdown loaded and at
// liftoff. One tank, full at the top, the payload left on the ground.
// Orbiting: a stable orbit lies inside about half the body's Hill radius (where its gravity, not the
// planet's or the Sun's, holds a craft); it must clear the surface. And where escape speed is a few m/s,
// gravity is weaker than the push of sunlight on a craft a few km out, the field is lumpy, and orbits
// are fragile: real missions hover there.
import { readFileSync, writeFileSync } from 'node:fs';
import { PHYS } from '../src/model/l1';
import type { Catalog, World } from '../src/data/schema';

const w = JSON.parse(readFileSync('scenarios/starter/world.json', 'utf8')) as World;
const cat = JSON.parse(readFileSync('scenarios/starter/catalog.json', 'utf8')) as Catalog;
const args = process.argv.slice(2), out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
const G0 = 9.80665e-3, AU = 1.495978707e8, TWR = w.rules?.min_surface_twr ?? 1.2, CLIMB = 1.1;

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
  const g = mu / R / R * 1000, vesc = Math.sqrt(2 * mu / R), vc = Math.sqrt(mu / R), climb = CLIMB * vc;
  // Orbiting: room for one (half the Hill radius beyond the surface), and gravity worth orbiting in.
  const room = hill / 2 / R;
  const regime = room < 1.5 ? 'no room: close approach' : vesc < 0.02 ? 'too weak: close approach' : room < 2.5 ? 'tight orbit' : 'orbit';
  const cells = movers.map(m => {
    const x = Math.exp(climb / m.ve), mMax = m.thrust / (TWR * g * 1e-3) / 1000 * 1000 / 1000; // t, at T/W 1.2: kN / (m/s²) = t
    const lim = m.thrust / (TWR * g); // t
    // Propellant: (dry + tank + P)/x − P ≥ dry·x  →  P ≤ ((dry + tank)/x − dry·x) / (1 − 1/x)
    const pProp = ((m.dry + m.tank) / x - m.dry * x) / (1 - 1 / x);
    // Thrust: touchdown (dry + tank + P)/x ≤ lim, and liftoff empty (dry + tank)/x ≤ lim.
    const pThrust = lim * x - m.dry - m.tank, liftsEmpty = (m.dry + m.tank) / x <= lim;
    void mMax;
    if (!liftsEmpty) return 'too heavy to lift off';
    if (pProp < 0) return 'not on one tank';
    const p = Math.min(pProp, pThrust);
    if (p < 0) return 'too heavy to land full';
    const big = p >= 1000;
    return `${big ? '1,000+' : p >= 10 ? Math.round(p) : p.toFixed(1)} t${pThrust < pProp && !big ? ' (thrust)' : ''}`;
  });
  const where = b.parent === 'sun' ? (b.group === 'kuiper_belt' ? 'Kuiper belt' : b.group === 'near_earth' ? 'near-Earth' : 'main belt') : (w.bodies.find(x => x.id === b.parent)?.name ?? b.parent!);
  return { id: b.id, name: b.name ?? b.id, where, g, vesc, climb, hill, R, regime, cells };
});

const f = (x: number, d = 2) => x.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const speed = (kms: number) => kms < 0.1 ? `${f(kms * 1000, kms < 0.01 ? 2 : 1)} m/s` : `${f(kms)} km/s`;
const lines: string[] = [];
lines.push(`# What can land on what`, '', `Most payload landed from a low orbit and the mover back up empty, on one full tank of its own; T/W at least ${TWR} on the ground. Climb ≈ ${CLIMB} × circular speed at the surface.`, '');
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
