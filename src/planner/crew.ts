import type { Id } from '../data/schema';
import type { WalkResult } from './walk';

/**
 * People on a repeating voyage, counted over one cycle (a later run, prep stay to return).
 *
 * Away from home, people put down and picked up again keep posts staffed: posts = people present on
 * average over the cycle (people delivered per cycle × tour ÷ cycle length, Little's law), found by
 * following the headcount at each place through the cycle. A tour can span cycles: picked up before
 * the next lot is put down. People put down and never picked up settle there; people picked up and
 * never put down are brought back. At home (where the cycle starts, and wherever crew come and go
 * during that first stay) people only come and go.
 *
 * Underway is the time any crew is aboard, not multiplied by heads: a stay counts if someone stays
 * aboard through it. Stretches are the continuous spells aboard (out, back).
 */
export interface CrewPlace { node: Id; perCycle: number; posts: number; tourD: number; net: number }
export interface CrewRates { places: CrewPlace[]; underwayD: number; stretches: number[] }

export function crewRates(w: WalkResult): CrewRates | null {
  const d = w.totals.days;
  if (!(d > 0) || !w.crewEvents.length) return null;
  const start = w.rows[0]?.day ?? 0;
  // Home: where the cycle starts, and anywhere crew come and go during that first stay (the surface
  // below, when a lander shuttles them up and down while the train waits in orbit).
  const homes = new Set<Id>();
  if (w.rows[0]?.kind === 'stay' && w.rows[0].node) homes.add(w.rows[0].node);
  for (const e of w.crewEvents) if (e.row === 0) homes.add(e.node);
  const at = (row: number, end: boolean) => {
    const r = w.rows[Math.min(row, w.rows.length - 1)];
    return Math.min(d, Math.max(0, r.day - start + (end ? r.durationD : 0)));
  };
  const byNode = new Map<Id, { t: number; q: number }[]>();
  for (const e of w.crewEvents) {
    if (homes.has(e.node)) continue;
    const l = byNode.get(e.node) ?? [];
    l.push({ t: at(e.row, e.end), q: e.q });
    byNode.set(e.node, l);
  }
  const places: CrewPlace[] = [];
  for (const [node, ev] of byNode) {
    ev.sort((a, b) => a.t - b.t);
    const net = ev.reduce((a, e) => a + e.q, 0);
    const perCycle = ev.filter(e => e.q > 0).reduce((a, e) => a + e.q, 0);
    // Headcount through the cycle; a baseline so it never goes negative (people from the previous cycle).
    let c = 0, min = 0;
    for (const e of ev) { c += e.q; min = Math.min(min, c); }
    let posts = 0;
    if (Math.abs(net) < 1e-9 && perCycle > 0) {
      const base = -min;
      let t = 0, n = base, area = 0;
      for (const e of ev) { area += n * (e.t - t); t = e.t; n += e.q; }
      area += n * (d - t);
      posts = area / d;
    }
    places.push({ node, perCycle, posts, tourD: perCycle > 0 ? (posts * d) / perCycle : 0, net });
  }
  // Time with crew aboard, and the continuous spells of it.
  const spans: { from: number; to: number }[] = [];
  for (const r of w.rows) {
    const aboard = r.kind === 'stay' ? (r.crewMid ?? 0) > 0 && (r.crew ?? 0) > 0 : (r.crew ?? 0) > 0;
    if (!aboard || r.durationD <= 0) continue;
    const from = r.day - start, to = from + r.durationD;
    const last = spans[spans.length - 1];
    if (last && Math.abs(last.to - from) < 1e-6) last.to = to;
    else spans.push({ from, to });
  }
  if (spans.length > 1 && spans[0].from < 1e-6 && Math.abs(spans[spans.length - 1].to - d) < 1e-6) {
    const last = spans.pop()!;
    spans[0] = { from: last.from - d, to: spans[0].to };
  }
  const stretches = spans.map(s => s.to - s.from);
  return { places, underwayD: stretches.reduce((a, b) => a + b, 0), stretches };
}

