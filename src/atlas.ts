import type { Body, Game, Id, Structure, World, WorldNode } from './data/schema';

// The Atlas: the world as nested lists for the player. Groups (a planetary system, or a named
// grouping such as an asteroid field) hold bodies; bodies hold nodes, on the surface or in space;
// nodes hold what is there: structures, colonies, stock, idle cars and movers.

const pretty = (id: string) => id.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

export const bodyName = (w: World, id: Id) => w.bodies.find(b => b.id === id)?.name ?? pretty(id);
export const nodeName = (w: World, id: Id) => w.nodes.find(n => n.id === id)?.name ?? pretty(id);

export interface Group { id: Id; name: string; note?: string; primary?: Body; bodies: Body[] }

const isStar = (b: Body) => b.kind === 'star' || b.parent === null;

/** The body directly under a star that this body belongs to (a moon's planet, or the planet itself). */
function topOf(w: World, b: Body): Body {
  let cur = b;
  for (let i = 0; i < 20; i++) {
    const parent = w.bodies.find(x => x.id === cur.parent);
    if (!parent || isStar(parent)) return cur;
    cur = parent;
  }
  return cur;
}

/** Distance from the star of a body's group, for ordering groups. */
const num = (x: unknown) => (typeof x === 'number' ? x : undefined);
const distAu = (b: Body) => num(b.position?.orbit_au) ?? Infinity;
const dist = (b: Body) => num(b.position?.orbit_km) ?? num(b.position?.orbit_au) ?? 0;

/** The Atlas groups, nearest the star first: named groups from the world, then planetary systems. */
export function groups(w: World): Group[] {
  const out = new Map<Id, Group>();
  for (const b of w.bodies) {
    if (isStar(b)) continue;
    const named = b.group ?? topOf(w, b).group;
    if (named) {
      const g = w.groups?.find(x => x.id === named);
      if (!out.has(named)) out.set(named, { id: named, name: g?.name ?? pretty(named), note: g?.note, bodies: [] });
      out.get(named)!.bodies.push(b);
      continue;
    }
    const top = topOf(w, b);
    if (!out.has(top.id)) out.set(top.id, { id: top.id, name: `${bodyName(w, top.id)} system`, primary: top, bodies: [] });
    out.get(top.id)!.bodies.push(b);
  }
  const order = (g: Group) => Math.min(...g.bodies.map(b => distAu(topOf(w, b))));
  const list = [...out.values()].sort((a, b) => order(a) - order(b));
  // Within a group: the primary first, then by distance from it.
  for (const g of list) g.bodies.sort((a, b) => (a.id === g.primary?.id ? -1 : b.id === g.primary?.id ? 1 : dist(a) - dist(b)));
  return list;
}

export const groupOf = (w: World, bodyId: Id) => groups(w).find(g => g.bodies.some(b => b.id === bodyId));

/** A node is on the surface (or in the air) or in space around its body. */
/** Readable node kinds. */
export const KIND_WORDS: Record<string, string> = { surface: 'surface', orbit: 'orbit', lpoint: 'Lagrange point', asteroid: 'asteroid orbit', atmosphere: 'in the atmosphere' };

export const onSurface = (n: WorldNode) => n.kind === 'surface' || n.kind === 'atmosphere';

export const nodesOf = (w: World, bodyId: Id) => w.nodes.filter(n => n.body === bodyId);

export type StockLine = { cargo: Id; qty: number | 'unlimited' };

export interface NodeContents {
  node: WorldNode;
  structures: (Structure & { active: boolean })[];
  colonies: Game['world']['colonies'];
  stock: StockLine[];
  cars: Game['snapshot']['cars'];
  movers: Game['snapshot']['movers'];
  routes: { edge: Id; to: Id; kind: string }[];
}

/** Everything at a node: what is built there, who lives there, what is in store and what is parked. */
export function nodeContents(g: Game, id: Id): NodeContents | null {
  const node = g.world.nodes.find(n => n.id === id);
  if (!node) return null;
  const raw = g.snapshot.stocks[id] ?? {};
  const stock: StockLine[] = Object.entries(raw)
    .map(([cargo, q]) => ({ cargo, qty: typeof q === 'number' ? q : 'unlimited' as const }))
    .filter(l => l.qty === 'unlimited' || l.qty > 1e-9);
  return {
    node,
    structures: g.world.structures.filter(s => s.node === id).map(s => ({ ...s, active: g.snapshot.structures[s.id]?.active ?? false })),
    colonies: g.world.colonies.filter(c => c.node === id),
    stock,
    cars: g.snapshot.cars.filter(c => c.at?.node === id),
    movers: g.snapshot.movers.filter(m => m.at?.node === id),
    routes: g.world.edges.filter(e => e.from === id).map(e => ({ edge: e.id, to: e.to, kind: e.kind })),
  };
}

/** Totals for a body or group, for one-line summaries in lists. */
export function tally(g: Game, nodeIds: Id[]) {
  let structures = 0, cars = 0, movers = 0, crew = 0;
  for (const id of nodeIds) {
    const c = nodeContents(g, id);
    if (!c) continue;
    structures += c.structures.length;
    cars += c.cars.length;
    movers += c.movers.length;
    crew += c.colonies.reduce((a, x) => a + x.crew_needed, 0);
  }
  return { structures, cars, movers, crew };
}
