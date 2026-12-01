// Correct level 0's stored data from level 2: each planet's starting angle to its real longitude at
// the epoch, and each interplanetary edge's window (first optimum, slope) and costs to what the
// pork-chop search finds. Times and window periods are kept. Rewrites scenarios/starter/world.json.
// Run: npx tsx scripts/calibrate-l0.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { World } from '../src/data/schema';
import { julianDay, longitude, searchWindows } from '../src/model/l2';

const file = join(import.meta.dirname, '..', 'scenarios', 'starter', 'world.json');
const text = readFileSync(file, 'utf8');
const w = JSON.parse(text) as World;
const r1 = (n: number) => Math.round(n * 10) / 10;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)]; };

// The file keeps one object per line; write each changed object back in that style.
// Speeds and AU stay written with a decimal (6.0, not 6), as the file has them; zero stays 0.
const fmt = (v: unknown, key = ''): string => Array.isArray(v) ? `[${v.map(x => fmt(x)).join(', ')}]`
  : v && typeof v === 'object' ? `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${fmt(x, k)}`).join(', ')}}`
  : typeof v === 'number' && Number.isInteger(v) && v !== 0 && /(_kms|_au)$/.test(key) ? `${v}.0`
  : JSON.stringify(v);
let out = text;
const replaceLine = (id: string, obj: unknown) => {
  const re = new RegExp(`^(\\s*)\\{"id": "${id}",.*?\\}(,?)$`, 'm');
  if (!re.test(out)) throw new Error(`no line for ${id}`);
  out = out.replace(re, (_m, indent, comma) => `${indent}${fmt(obj)}${comma}`);
};

const log: string[] = [];
const epochJd = julianDay(w.epoch!);
for (const b of w.bodies.filter(x => x.parent === 'sun')) {
  const p = b.position as { phase0_deg?: number } | undefined;
  if (p?.phase0_deg === undefined) continue;
  const real = Math.round(longitude(b.id, epochJd) * 10) / 10;
  log.push(`${b.id}: phase ${p.phase0_deg}° → ${real}°`);
  p.phase0_deg = real;
  replaceLine(b.id, b);
}

for (const e of w.edges.filter(x => x.kind === 'interplanetary')) {
  let changed = false;
  for (const v of e.variants) {
    const res = searchWindows(w, e, v);
    if (res.unsupported || !res.windows.length) continue;
    const opt = res.windows.map(x => x.optimum);
    const dep = r1(median(opt.map(o => o.dep)));
    const arr = res.arrivalUnknown || v.flyby ? undefined : r1(median(opt.map(o => o.arr ?? 0)));
    log.push(`${e.id} ${v.id}: ${v.departure_kms} + ${v.arrival_kms} → ${dep} + ${arr ?? v.arrival_kms}`);
    v.departure_kms = dep;
    if (arr !== undefined) v.arrival_kms = arr;
    // The window itself follows the Hohmann variant (or the only one).
    if (e.window && (v.id === 'hohmann' || e.variants.length === 1)) {
      const first = Math.round(opt[0].departDay);
      const slopes = res.windows.map(x => x.slope).filter((x): x is number => x !== undefined);
      const slope = Math.max(0.001, Math.round(median(slopes) * 1000) / 1000);
      log.push(`  window: first ${e.window.first_optimum_d} → ${first}, slope ${e.window.dv_slope_kms_per_d} → ${slope}`);
      e.window.first_optimum_d = first;
      e.window.dv_slope_kms_per_d = slope;
    }
    changed = true;
  }
  if (changed) replaceLine(e.id, e);
}

writeFileSync(file, out);
console.log(log.join('\n'));
