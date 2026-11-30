import type { Id, LegPhase, StayPhase, Voyage, World } from './schema';

// Voyage structure: every voyage opens and closes with a stay, and stays sit at the ends of
// their leg's edge. Shared by the validator and the planner.

/** A leg's phases with the transfer marker placed: explicit, or before the first stay at the edge's destination. */
export function placeTransfer(phases: LegPhase[] | undefined, to: Id): LegPhase[] {
  const list = phases ?? [];
  if (list.some(p => p.type === 'transfer')) return list;
  const i = list.findIndex(p => p.type === 'stay' && p.node === to);
  return i === -1 ? [...list, { type: 'transfer' }] : [...list.slice(0, i), { type: 'transfer' }, ...list.slice(i)];
}

export function openingStay(v: Voyage): StayPhase | undefined {
  const p = v.legs[0]?.phases?.[0];
  return p?.type === 'stay' ? p : undefined;
}

export function structureProblems(world: World, v: Voyage): string[] {
  const out: string[] = [];
  if (v.legs.length === 0) return ['the voyage has no legs'];
  const edges = v.legs.map(l => world.edges.find(e => e.id === l.edge));
  if (edges.some(e => !e)) return []; // unknown edges are reported elsewhere

  const first = edges[0]!;
  const open = openingStay(v);
  if (!open) out.push(`the voyage must open with a stay at ${first.from}`);
  else if (open.node !== first.from) out.push(`the opening stay is at ${open.node}, but the first leg leaves from ${first.from}`);

  const last = edges[edges.length - 1]!;
  const lastPhases = v.legs[v.legs.length - 1].phases ?? [];
  const closer = lastPhases[lastPhases.length - 1];
  const variantOf = (i: number) => edges[i]!.variants.find(x => x.id === v.legs[i].variant);
  v.legs.forEach((_, i) => {
    if (variantOf(i)?.flyby && i < v.legs.length - 1) out.push(`leg ${i + 1} is a flyby; for now a flyby can only end a voyage`);
  });
  if (variantOf(v.legs.length - 1)?.flyby) {
    // One-way exception: a voyage that ends in a flyby has no closing stay.
    if (v.closing === 'opening' || v.repeatable) out.push(`a voyage that ends in a flyby is one-way: it can't repeat or close at its opening stay`);
    let after = false;
    for (const ph of placeTransfer(lastPhases, last.to)) {
      if (ph.type === 'transfer') after = true;
      else if (after) out.push(`a voyage that ends in a flyby can't have a stay after it (${ph.node})`);
    }
  } else if (v.closing === 'opening') {
    if (!v.repeatable) out.push(`closing at the opening stay needs a repeatable voyage`);
    if (open && last.to !== open.node) out.push(`the voyage ends at ${last.to}, not at its opening stay (${open.node})`);
  } else if (closer?.type !== 'stay' || closer.node !== last.to) {
    out.push(`the voyage must close with a stay at ${last.to}`);
  }

  // Setup: stays and locals only, joined end to end, finishing where the opening stay is.
  if (v.setup) {
    let at: Id | undefined;
    v.setup.phases.forEach((ph, k) => {
      const where = `setup phase ${k + 1}`;
      if (ph.type === 'stay') {
        if (at && ph.node !== at) out.push(`${where}: a stay at ${ph.node}, but the train is at ${at}`);
        at = ph.node;
      } else if (ph.type === 'local') {
        const e = world.edges.find(x => x.id === ph.edge);
        if (!e) { out.push(`${where}: unknown edge ${ph.edge}`); return; }
        if (e.kind !== 'local') { out.push(`${where}: ${ph.edge} is not a local edge; a setup has only stays and locals (move a train between systems with a separate voyage)`); return; }
        if (at && e.from !== at) out.push(`${where}: ${ph.edge} leaves from ${e.from}, but the train is at ${at}`);
        at = e.to;
      } else {
        out.push(`${where}: a setup has only stays and locals`);
      }
    });
    if (at && at !== first.from) out.push(`the setup ends at ${at}, but the voyage opens at ${first.from}`);
  }

  v.legs.forEach((leg, i) => {
    const e = edges[i]!;
    if (i > 0 && e.from !== edges[i - 1]!.to) out.push(`leg ${i + 1} leaves from ${e.from}, but leg ${i} arrived at ${edges[i - 1]!.to}`);
    let after = false;
    for (const ph of placeTransfer(leg.phases, e.to)) {
      if (ph.type === 'transfer') { after = true; continue; }
      const want = after ? e.to : e.from;
      if (ph.node !== want) out.push(`leg ${i + 1}: a stay at ${ph.node} ${after ? 'after' : 'before'} the transfer should be at ${want}`);
    }
  });
  return out;
}
