import type { Id, Leg, LegPhase, StayPhase, Voyage, World } from './schema';

// Voyage structure, shared by the validator and the planner:
//  - a setup, done once: it starts and ends with a stay, holds only stays and locals joined end to
//    end, and its last stay (the first run's prep) is at the first leg's origin;
//  - legs joined end to end, each stay at its leg's edge ends; the first leg has no stay before it
//    leaves;
//  - a closing stay at the last leg's destination, except after a flyby (one-way); a repeatable
//    voyage closes at its origin, and that stay is the next run's prep.

/** A leg's phases with the transfer marker placed: explicit, or before the first stay at the edge's destination. */
export function placeTransfer(phases: LegPhase[] | undefined, to: Id): LegPhase[] {
  const list = phases ?? [];
  if (list.some(p => p.type === 'transfer')) return list;
  const i = list.findIndex(p => p.type === 'stay' && p.node === to);
  return i === -1 ? [...list, { type: 'transfer' }] : [...list.slice(0, i), { type: 'transfer' }, ...list.slice(i)];
}

/** Where a leg leaves from and goes to: its edge's ends, or the ends it names (a live leg). */
export function legEnds(world: World, leg: Leg): { from: Id; to: Id } | undefined {
  if (leg.edge) { const e = world.edges.find(x => x.id === leg.edge); return e ? { from: e.from, to: e.to } : undefined; }
  return leg.from && leg.to ? { from: leg.from, to: leg.to } : undefined;
}

/** A leg with no stored edge: worked out live from the orbits. */
export const isLiveLeg = (leg: Leg) => !leg.edge;

/** A voyage with no movers: a course kept to try consists on, which can't be checked. */
export const isPseudo = (v: Voyage) => v.movers.length === 0;

/** The setup's last stay: the first run's prep. */
export function prepStay(v: Voyage): StayPhase | undefined {
  const p = v.setup?.phases.at(-1);
  return p?.type === 'stay' ? p : undefined;
}

/** The last leg's closing stay, if it has one. */
export function closingStay(v: Voyage): StayPhase | undefined {
  const last = v.legs.at(-1);
  const p = last?.phases?.at(-1);
  return p?.type === 'stay' ? p : undefined;
}

export function structureProblems(world: World, v: Voyage): string[] {
  const out: string[] = [];
  if (v.legs.length === 0) return ['the voyage has no legs'];
  const edges = v.legs.map(l => legEnds(world, l));
  if (edges.some(e => !e)) return []; // unknown edges and ends are reported elsewhere
  const first = edges[0]!;
  const last = edges[edges.length - 1]!;

  // Setup.
  const ph = v.setup?.phases ?? [];
  if (ph.length === 0) out.push(`the voyage needs a setup: at least a stay at ${first.from}`);
  else {
    if (ph[0].type !== 'stay') out.push('the setup must start with a stay');
    if (ph[ph.length - 1].type !== 'stay') out.push(`the setup must end with a stay at ${first.from}`);
    let at: Id | undefined;
    ph.forEach((p, k) => {
      const where = `setup phase ${k + 1}`;
      if (p.type === 'stay') {
        if (at && p.node !== at) out.push(`${where}: a stay at ${p.node}, but the train is at ${at}`);
        at = p.node;
      } else if (p.type === 'local') {
        const e = world.edges.find(x => x.id === p.edge);
        if (!e) { out.push(`${where}: unknown edge ${p.edge}`); return; }
        if (e.kind !== 'local') { out.push(`${where}: ${p.edge} is not a local edge; a setup has only stays and locals (move a train between systems with a separate voyage)`); return; }
        if (at && e.from !== at) out.push(`${where}: ${p.edge} leaves from ${e.from}, but the train is at ${at}`);
        at = e.to;
      } else {
        out.push(`${where}: a setup has only stays and locals`);
      }
    });
    if (at && at !== first.from) out.push(`the setup ends at ${at}, but the first leg leaves from ${first.from}`);
  }

  // Legs.
  v.legs.forEach((leg, i) => {
    const e = edges[i]!;
    if (i > 0 && e.from !== edges[i - 1]!.to) out.push(`leg ${i + 1} leaves from ${e.from}, but leg ${i} arrived at ${edges[i - 1]!.to}`);
    let after = false;
    for (const p of placeTransfer(leg.phases, e.to)) {
      if (p.type === 'transfer') { after = true; continue; }
      if (i === 0 && !after) { out.push(`leg 1 has a stay at ${p.node} before it leaves; that belongs in the setup's last stay`); continue; }
      const want = after ? e.to : e.from;
      if (p.node !== want) out.push(`leg ${i + 1}: a stay at ${p.node} ${after ? 'after' : 'before'} the transfer should be at ${want}`);
    }
  });

  // Orbits a train only passes through: no stays there.
  const passing = new Set(world.nodes.filter(n => n.pass_through).map(n => n.id));
  const stays = [...ph, ...v.legs.flatMap(l => l.phases ?? [])].filter((p): p is StayPhase => p.type === 'stay');
  for (const n of new Set(stays.filter(p => passing.has(p.node)).map(p => p.node))) out.push(`a stay at ${n}: trains only pass through it`);

  // Ending.
  const variantOf = (i: number) => world.edges.find(e => e.id === v.legs[i].edge)?.variants.find(x => x.id === v.legs[i].variant);
  v.legs.forEach((_, i) => {
    if (variantOf(i)?.flyby && i < v.legs.length - 1) out.push(`leg ${i + 1} is a flyby; for now a flyby can only end a voyage`);
  });
  const lastPhases = v.legs[v.legs.length - 1].phases ?? [];
  if (variantOf(v.legs.length - 1)?.flyby) {
    // One-way exception: a voyage that ends in a flyby has no closing stay.
    if (v.repeatable) out.push(`a voyage that ends in a flyby is one-way: it can't repeat`);
    let after = false;
    for (const p of placeTransfer(lastPhases, last.to)) {
      if (p.type === 'transfer') after = true;
      else if (after) out.push(`a voyage that ends in a flyby can't have a stay after it (${p.node})`);
    }
  } else {
    const closer = closingStay(v);
    if (!closer || closer.node !== last.to) out.push(`the voyage must close with a stay at ${last.to}`);
    if (v.repeatable && last.to !== first.from) out.push(`a repeatable voyage must close where it starts (${first.from}), not at ${last.to}`);
  }
  return out;
}
