import type { CouplerSize, Game, Id } from './schema';
import { CARGO_TAGS, COUPLER_SIZES, DRIVE_FUNCTIONS, DRIVE_TAGS, HEADINGS, MOVER_CATEGORIES, PARK_OP_KINDS, carTypeOf, couplersOf, craftType } from './schema';
import { structureProblems } from './voyage';
import { passPlanet } from '../model/pass';
import { datedLeg, serviceVoyage } from '../planner/services';
import { accepts, canPlace, couplerCounts, slotsOf, validSlotKey } from './couplers';
import { SPACE_STRUCTURE_KINDS, carsOn, isInSpace, stationAt, storeStructures } from './stations';

// Checks that every reference in a game resolves, plus a few structural rules
// from the rulebook. Errors make a game unusable; warnings are worth a look.

export interface Issue {
  level: 'error' | 'warning';
  where: string; // e.g. "world.edges[leo-llo].to"
  message: string;
}

const SITE_OK: Record<string, string[]> = {
  surface: ['surface', 'asteroid'],
  orbit: ['orbit', 'lpoint', 'asteroid'],
  atmosphere: ['atmosphere', 'asteroid'],
  any: ['surface', 'orbit', 'lpoint', 'asteroid', 'atmosphere'],
};

export function validate(g: Game): Issue[] {
  const issues: Issue[] = [];
  const err = (where: string, message: string) => issues.push({ level: 'error', where, message });
  const warn = (where: string, message: string) => issues.push({ level: 'warning', where, message });

  const ids = <T extends { id: Id }>(list: T[], label: string) => {
    const m = new Map<Id, T>();
    for (const x of list) {
      if (m.has(x.id)) err(`${label}[${x.id}]`, `duplicate id "${x.id}"`);
      m.set(x.id, x);
    }
    return m;
  };

  const { catalog: c, world: w, plans: p, snapshot: s } = g;
  const cargo = ids(c.cargo_types, 'catalog.cargo_types');
  const cars = ids(c.car_types, 'catalog.car_types');
  const movers = ids(c.mover_classes, 'catalog.mover_classes');
  const facilities = ids(c.facility_types, 'catalog.facility_types');
  const bodies = ids(w.bodies, 'world.bodies');
  const nodes = ids(w.nodes, 'world.nodes');
  const edges = ids(w.edges, 'world.edges');
  const structures = ids(w.structures, 'world.structures');
  const groups = c.class_groups ?? {};
  const classes = new Set(['commodity', 'mail', 'samples', 'special', 'crew']);

  // --- catalog ---
  for (const [gname, members] of Object.entries(groups))
    for (const m of members)
      if (!cargo.has(m) && !classes.has(m)) err(`catalog.class_groups.${gname}`, `"${m}" is not a cargo id or class`);

  const holdable = (h: Id) => cargo.has(h) || classes.has(h) || h in groups;
  for (const f of c.facility_types) {
    const flows: [string, Record<Id, number> | undefined][] = [['inputs', f.inputs], ['outputs', f.outputs], ...Object.entries(f.outputs_by_tag ?? {}).map(([t, o]) => [`outputs_by_tag.${t}`, o] as [string, Record<Id, number>])];
    for (const [where, o] of flows) for (const k of Object.keys(o ?? {})) if (!cargo.has(k)) err(`catalog.facility_types[${f.id}].${where}`, `unknown cargo "${k}"`);
  }
  for (const id of c.mover_order ?? []) if (!movers.has(id)) warn('catalog.mover_order', `unknown mover class "${id}"`);
  for (const mc of c.mover_classes) {
    if (!mc.category) warn(`catalog.mover_classes[${mc.id}].category`, `no category (one of: ${Object.keys(MOVER_CATEGORIES).join(', ')})`);
    else if (!(mc.category in MOVER_CATEGORIES)) warn(`catalog.mover_classes[${mc.id}].category`, `unknown category '${mc.category}' (known: ${Object.keys(MOVER_CATEGORIES).join(', ')})`);
  }
  for (const mc of c.mover_classes) for (const md of mc.modes) if (md.tank_propellants) {
    if (!md.tank_t) err(`catalog.mover_classes[${mc.id}].modes[${md.id}].tank_propellants`, 'only a mode with a tank can say what its tank holds');
    if (md.propellant && !md.tank_propellants.includes(md.propellant)) err(`catalog.mover_classes[${mc.id}].modes[${md.id}].tank_propellants`, `must include the mode's own propellant "${md.propellant}"`);
    for (const k of md.tank_propellants) if (!cargo.has(k)) err(`catalog.mover_classes[${mc.id}].modes[${md.id}].tank_propellants`, `unknown cargo "${k}"`);
  }
  for (const mc of c.mover_classes) if (mc.build) {
    if (!facilities.has(mc.build.at)) err(`catalog.mover_classes[${mc.id}].build.at`, `unknown facility type "${mc.build.at}"`);
    for (const k of Object.keys(mc.build.from)) if (!cargo.has(k)) err(`catalog.mover_classes[${mc.id}].build.from`, `unknown cargo "${k}"`);
  }
  for (const ct of c.car_types) {
    for (const h of ct.holds ?? []) if (!holdable(h)) err(`catalog.car_types[${ct.id}].holds`, `"${h}" is not a cargo id, class or group`);
    if (ct.kind === 'tender' && (ct.holds?.length ?? 0) !== 1)
      err(`catalog.car_types[${ct.id}].holds`, 'a tender must hold exactly one propellant');
    for (const e of ct.equipment ?? []) if (!facilities.has(e)) err(`catalog.car_types[${ct.id}].equipment`, `unknown facility type "${e}"`);
    if (ct.coupler !== undefined && !(ct.coupler in COUPLER_SIZES)) err(`catalog.car_types[${ct.id}].coupler`, `must be one of ${Object.keys(COUPLER_SIZES).join(', ')}`);
    // Aeroshells, and only aeroshells, go on aeroshell couplers, and each carries its rating.
    if ((ct.kind === 'aeroshell') !== (ct.coupler === 'aeroshell')) err(`catalog.car_types[${ct.id}].coupler`, ct.kind === 'aeroshell' ? 'an aeroshell goes on an aeroshell coupler ("coupler": "aeroshell")' : 'only an aeroshell goes on an aeroshell coupler');
    if (ct.kind === 'aeroshell') for (const k of ['max_entry_kms', 'max_protected_t'] as const) if (!(typeof ct[k] === 'number' && ct[k]! > 0)) err(`catalog.car_types[${ct.id}].${k}`, 'an aeroshell needs its rating: a positive number');
  }
  for (const mc of c.mover_classes) {
    const prim = mc.modes.filter(m => m.primary).length;
    // A mover with no drive at all (a station, an installation) has no primary mode either.
    if (mc.modes.length && prim !== 1) err(`catalog.mover_classes[${mc.id}].modes`, `needs exactly one primary mode (has ${prim})`);
    if (!mc.modes.length && !['station', 'installation'].includes(mc.category ?? '')) warn(`catalog.mover_classes[${mc.id}].modes`, 'a mover with no drive: only stations and installations are meant to stay put');
    for (const md of mc.modes) if (md.thrust_kn !== undefined && !(md.thrust_kn > 0)) err(`catalog.mover_classes[${mc.id}].modes[${md.id}].thrust_kn`, `must be greater than 0`);
    for (const md of mc.modes) if (md.accuracy !== undefined && !(md.accuracy > 0)) err(`catalog.mover_classes[${mc.id}].modes[${md.id}].accuracy`, `must be greater than 0`);
    for (const m of mc.modes) if (m.propellant && !cargo.has(m.propellant)) err(`catalog.mover_classes[${mc.id}].modes[${m.id}]`, `unknown propellant "${m.propellant}"`);
    for (const h of mc.hold?.holds ?? []) if (!holdable(h)) err(`catalog.mover_classes[${mc.id}].hold`, `"${h}" is not a cargo id, class or group`);
    for (const e of mc.equipment ?? []) if (!facilities.has(e)) err(`catalog.mover_classes[${mc.id}].equipment`, `unknown facility type "${e}"`);
    if (mc.coupler !== undefined && !(mc.coupler in COUPLER_SIZES)) err(`catalog.mover_classes[${mc.id}].coupler`, `must be one of ${Object.keys(COUPLER_SIZES).join(', ')}`);
    if (mc.couplers) {
      for (const k of Object.keys(mc.couplers)) if (!validSlotKey(k)) err(`catalog.mover_classes[${mc.id}].couplers`, `unknown coupler kind "${k}" (a size, or two joined by "|": ${Object.keys(COUPLER_SIZES).join(', ')})`);
      const n = Object.values(mc.couplers).reduce((a, b) => a + (b ?? 0), 0);
      if (n !== mc.max_cars) err(`catalog.mover_classes[${mc.id}].couplers`, `${n} couplers in all, but max_cars is ${mc.max_cars}`);
    }
  }

  // every cargo type should fit something
  const canHold = (cargoId: Id) => {
    const cls = cargo.get(cargoId)!.class;
    const all = [...c.car_types.map(x => x.holds ?? []), ...c.mover_classes.map(m => m.hold?.holds ?? [])];
    return all.some(hs => hs.some(h => h === cargoId || h === cls || (groups[h] ?? []).includes(cargoId) || (groups[h] ?? []).includes(cls)));
  };
  for (const ct of c.cargo_types) if (ct.class !== 'crew' && !canHold(ct.id)) warn(`catalog.cargo_types[${ct.id}]`, 'no car or hold can carry this cargo');

  // --- world ---
  for (const b of w.bodies) if (b.parent !== null && !bodies.has(b.parent)) err(`world.bodies[${b.id}].parent`, `unknown body "${b.parent}"`);
  for (const n of w.nodes) if (!bodies.has(n.body)) err(`world.nodes[${n.id}].body`, `unknown body "${n.body}"`);
  // Landings and lift-offs are thrust-checked against surface gravity; without it they aren't.
  for (const n of w.nodes) {
    const b = w.bodies.find(x => x.id === n.body);
    if (n.kind === 'surface' && b && !(b.surface_g_ms2! > 0)) warn(`world.bodies[${b.id}].surface_g_ms2`, `${n.id} is a surface node, but ${b.id} has no surface gravity, so landings there aren't checked for thrust`);
  }
  // Fixed launchers (mass drivers) point one way relative to the planet, so only on tidally locked bodies.
  for (const st of w.structures) {
    const f = c.facility_types.find(x => x.id === st.type);
    const body = w.bodies.find(b => b.id === w.nodes.find(n => n.id === st.node)?.body);
    if (f?.fixed_heading && !st.heading) err(`world.structures[${st.id}].heading`, `a ${st.type} needs a heading (${HEADINGS.join(', ')})`);
    if ((f?.fixed_heading || st.heading) && body && !body.tidally_locked) err(`world.structures[${st.id}]`, `${body.id} isn't tidally locked, so a fixed launcher there has no steady heading; mass drivers are for tidally locked bodies for now`);
  }
  for (const st of w.structures) if (st.heading && !HEADINGS.includes(st.heading)) err(`world.structures[${st.id}].heading`, `must be one of ${HEADINGS.join(', ')}`);
  for (const m of g.catalog.mover_classes) for (const md of m.modes) {
    const fns = (md.tags ?? []).filter(t => (DRIVE_FUNCTIONS as readonly string[]).includes(t));
    if (fns.length !== 1) warn(`catalog.mover_classes[${m.id}].modes[${md.id}].tags`, fns.length ? `more than one function tag (${fns.join(', ')})` : `no function tag (one of: ${DRIVE_FUNCTIONS.join(', ')})`);
  }
  for (const m of g.catalog.mover_classes) for (const md of m.modes) for (const t of md.tags ?? []) if (!(t in DRIVE_TAGS)) warn(`catalog.mover_classes[${m.id}].modes[${md.id}].tags`, `unknown drive tag '${t}' (known: ${Object.keys(DRIVE_TAGS).join(', ')})`);
  for (const c of g.catalog.cargo_types) for (const t of c.tags ?? []) if (!(t in CARGO_TAGS)) warn(`catalog.cargo_types[${c.id}].tags`, `unknown cargo tag '${t}' (known: ${Object.keys(CARGO_TAGS).join(', ')})`);
  // A notional L-point is never a stop: an L-point, and with no edges to or from it.
  for (const n of w.nodes) if (n.notional) {
    if (n.kind !== 'lpoint') err(`world.nodes[${n.id}]`, 'only a Lagrange point can be notional');
    for (const e of w.edges) if (e.from === n.id || e.to === n.id) err(`world.edges[${e.id}]`, `${n.id} is notional: no edges to or from it`);
  }
  for (const n of w.nodes) if (n.pass_through && !n.orbit_km) warn(`world.nodes[${n.id}]`, 'a pass-through node is an orbit: give it orbit_km so the calculators know its shape');
  for (const e of w.edges) for (const v of e.variants) if (v.lunar_window && !(v.window ?? e.window)) err(`world.edges[${e.id}].variants[${v.id}].lunar_window`, 'an inner window needs an outer one (the edge or variant window) to sit inside');
  for (const e of w.edges) for (const v of e.variants) if (v.heading && !HEADINGS.includes(v.heading)) err(`world.edges[${e.id}].variants[${v.id}].heading`, `must be one of ${HEADINGS.join(', ')}`);
  if (w.rules?.min_surface_twr !== undefined && !(w.rules.min_surface_twr > 0)) err('world.rules.min_surface_twr', 'must be greater than 0');
  for (const e of w.edges) {
    if (!nodes.has(e.from)) err(`world.edges[${e.id}].from`, `unknown node "${e.from}"`);
    if (!nodes.has(e.to)) err(`world.edges[${e.id}].to`, `unknown node "${e.to}"`);
    if (e.variants.length === 0) err(`world.edges[${e.id}].variants`, 'an edge needs at least one variant');
  }
  for (const st of w.structures) {
    const ft = facilities.get(st.type);
    const node = nodes.get(st.node);
    if (!ft) err(`world.structures[${st.id}].type`, `unknown facility type "${st.type}"`);
    if (!node) err(`world.structures[${st.id}].node`, `unknown node "${st.node}"`);
    if (ft && node && !SITE_OK[ft.site]?.includes(node.kind))
      err(`world.structures[${st.id}]`, `a ${ft.site} facility can't be built at a ${node.kind} node (${node.id})`);
    if (st.to && !nodes.has(st.to)) err(`world.structures[${st.id}].to`, `unknown node "${st.to}"`);
    if (st.serves && !edges.has(st.serves) && !nodes.has(st.serves)) err(`world.structures[${st.id}].serves`, `"${st.serves}" is not an edge or node`);
  }
  for (const col of w.colonies) if (!nodes.has(col.node)) err(`world.colonies[${col.id}].node`, `unknown node "${col.node}"`);
  // In space (orbits and L-points), stations are movers: only assists and beams still stand as
  // structures there, until they move onto stations too. Hypothetical structures are what-ifs, allowed anywhere.
  for (const st of w.structures) {
    const kind = facilities.get(st.type)?.kind;
    if (!st.hypothetical && isInSpace(w, st.node) && kind && !SPACE_STRUCTURE_KINDS.includes(kind)) err(`world.structures[${st.id}]`, `${st.node} is in space, where stations are movers: a ${st.type} goes on a station, as a car or as equipment`);
  }
  // Structures can't stand on a small body: everything there is movers and cars.
  for (const st of w.structures) {
    const body = w.bodies.find(b => b.id === w.nodes.find(n => n.id === st.node)?.body);
    if (body?.small_body) err(`world.structures[${st.id}]`, `${body.name ?? body.id} is a small body: structures can't stand there (use movers and cars, such as a station or a slug)`);
  }

  // --- plans ---
  const opNames = new Set<string>();
  for (const op of p.operations ?? []) {
    if (typeof op.name !== 'string' || !op.name) err('plans.operations', 'an operation needs a name');
    else if (opNames.has(op.name)) err(`plans.operations[${op.name}]`, 'two operations with the same name');
    else opNames.add(op.name);
  }
  // Parks: standing orders for parked movers, one per mover; only listed owners may do listed things.
  const parkIds = new Set<string>(), parked = new Set<string>();
  const shunts = (cls?: { equipment?: Id[] }) => (cls?.equipment ?? []).some(e => g.catalog.facility_types.find(f => f.id === e)?.kind === 'shunter');
  for (const pk of p.parks ?? []) {
    const where = `plans.parks[${pk.id}]`;
    if (parkIds.has(pk.id)) err(where, 'two parks with the same id');
    parkIds.add(pk.id);
    const m = s.movers.find(x => x.id === pk.mover);
    if (!m) { err(`${where}.mover`, `no mover "${pk.mover}" in the snapshot`); continue; }
    if (parked.has(pk.mover)) err(`${where}.mover`, `${pk.mover} already has a park`);
    parked.add(pk.mover);
    if (typeof m.at?.node !== 'string' || Object.keys(m.at).some(k => k !== 'node')) warn(`${where}.mover`, `${pk.mover} isn't parked at a place`);
    const cls = g.catalog.mover_classes.find(c => c.id === m.class);
    // Loading, unloading and refuelling from a mover's store needs a shunter: a station.
    const storeOps = (pk.allows ?? []).flatMap(a => a.ops ?? []).filter(o => o === 'load' || o === 'unload' || o === 'refuel');
    if (cls && storeOps.length && !shunts(cls)) warn(`${where}.allows`, `${pk.mover} has no cargo shunter, so it has no store to ${[...new Set(storeOps)].join(' or ')} from`);
    const offered = pk.offers?.cargo ?? [];
    for (const c of [...(Array.isArray(offered) ? offered : Object.keys(offered)), ...(pk.accepts?.cargo ?? [])]) if (!cargo.has(c)) err(`${where}`, `unknown cargo "${c}" in its orders`);
    if (!Array.isArray(offered)) for (const [c, q] of Object.entries(offered)) if (q !== 'all' && !(typeof q === 'number' && q >= 0)) err(`${where}.offers.cargo`, `${c}: an amount (t, or people) or "all", not ${JSON.stringify(q)}`);
    // A car type (any spare one of it), or a particular car on that mover.
    for (const c of pk.offers?.cars ?? []) if (!carTypeOf(g.catalog, c) && !carsOn(g, pk.mover).some(x => x.id === c)) err(`${where}.offers.cars`, `${c} isn't a car type, or a car on ${pk.mover}`);
    for (const t of pk.accepts?.loaded ?? []) if (!carTypeOf(g.catalog, t)) err(`${where}.accepts.loaded`, `unknown car type "${t}"`);
    for (const t of pk.accepts?.cars ?? []) if (!carTypeOf(g.catalog, t)) err(`${where}.accepts.cars`, `unknown car type "${t}"`);
    for (const a of pk.allows ?? []) {
      if (typeof a.owner !== 'string' || !a.owner) err(`${where}.allows`, 'each entry names an owner');
      for (const o of a.ops ?? []) if (!PARK_OP_KINDS.includes(o)) err(`${where}.allows`, `unknown order "${o}" (known: ${PARK_OP_KINDS.join(', ')})`);
      for (const c of a.cargo ?? []) if (!cargo.has(c)) err(`${where}.allows`, `unknown cargo "${c}"`);
    }
  }
  // Every station has a park: what it allows other owners is its whole reason for being.
  for (const m of s.movers) if (g.catalog.mover_classes.find(c => c.id === m.class)?.category === 'station' && !parked.has(m.id)) warn(`snapshot.movers[${m.id}]`, `the station ${m.id} has no park in the plans, so it allows other owners nothing`);
  // Services: a repeating plan with its trains; date-free legs, closing at its start.
  for (const sv of p.services ?? []) {
    const at = `plans.services[${sv.id}]`;
    if (!sv.trains?.length) warn(at, 'a service with no trains: nothing runs it');
    const ids = new Set<string>();
    for (const t of sv.trains ?? []) { if (ids.has(t.id)) err(`${at}.trains`, `two trains called "${t.id}"`); ids.add(t.id); }
    for (const m of sv.movers) if (!movers.has(m)) err(`${at}.movers`, `unknown mover class "${m}"`);
    for (const m of structureProblems(w, serviceVoyage(sv))) warn(at, m);
    sv.legs.forEach((l, i) => { const why = datedLeg(l); if (why) err(`${at}.legs[${i}]`, `a service's legs can't be tied to dates: ${why}`); });
  }
  for (const v of p.voyages) {
    for (const m of structureProblems(w, v)) (v.status === 'active' ? err : warn)(`plans.voyages[${v.id}]`, m);
    if (v.operation !== undefined && typeof v.operation !== 'string') err(`plans.voyages[${v.id}].operation`, 'an operation is a piece of text, such as "Operation Laelaps"');
    for (const m of v.movers) if (!movers.has(m)) err(`plans.voyages[${v.id}].movers`, `unknown mover class "${m}"`);
    // Couple orders name a car type, or a mover class to carry as a car.
    const stays = [...v.setup.phases, ...v.legs.flatMap(l => l.phases ?? [])].filter(p => p.type === 'stay');
    for (const st of stays) for (const o of st.ops ?? []) {
      if (o.op === 'swap' && (o.car === undefined || o.take === undefined)) { err(`plans.voyages[${v.id}]`, `a swap at ${st.node} needs a car from the train and a car to take`); continue; }
      if (o.op !== 'couple' && o.op !== 'swap') continue;
      if (o.take !== undefined) {
        const car = s.cars.find(c => c.id === o.take);
        if (!car) warn(`plans.voyages[${v.id}]`, `${o.op} at ${st.node}: no car "${o.take}" in the snapshot to take`);
        else if (o.car_type && o.car_type !== car.type) err(`plans.voyages[${v.id}]`, `${o.op} at ${st.node}: ${o.take} is a ${car.type}, not a ${o.car_type}`);
        continue;
      }
      if (!o.car_type) err(`plans.voyages[${v.id}]`, `a couple order at ${st.node} names no car_type`);
      else if (!cars.has(o.car_type) && !movers.has(o.car_type)) err(`plans.voyages[${v.id}]`, `couple at ${st.node}: unknown car type or mover class "${o.car_type}"`);
    }
    // Parking: real cargo and car types, cars by a handle the voyage couples, and only where it doesn't repeat.
    if (v.park) {
      const where = `plans.voyages[${v.id}].park`;
      if (v.repeatable) err(where, 'a repeatable voyage closes back at its start and doesn\'t park (for now)');
      for (const k of [...Object.keys(v.park.offers.cargo), ...v.park.accepts.cargo]) if (!cargo.has(k)) err(where, `unknown cargo "${k}"`);
      for (const t of v.park.accepts.cars) if (!cars.has(t)) err(where, `unknown car type "${t}"`);
      const handles = new Set(stays.flatMap(st => (st.ops ?? []).flatMap(o => (o.op === 'couple' || o.op === 'swap') && o.as ? [o.as] : [])));
      for (const h of v.park.offers.cars) if (!handles.has(h)) err(where, `offers car "${h}", which the voyage never couples`);
    }
    v.legs.forEach((leg, i) => {
      // A departure helped by an assist: one that exists and throws (where it stands is checked by the walk).
      if (leg.departure) {
        const st = g.world.structures.find(x => x.id === leg.departure!.assist), f = st && g.catalog.facility_types.find(x => x.id === st.type);
        if (!st) err(`plans.voyages[${v.id}].legs[${i}].departure.assist`, `unknown structure "${leg.departure.assist}"`);
        else if (f?.kind !== 'assist' || !f.dv_kms) err(`plans.voyages[${v.id}].legs[${i}].departure.assist`, `${st.id} (${st.type}) isn't an assist that throws`);
      }
      // A pass (the leg optimizer's): a live leg into LEO, nothing done there, and a leg after it to leave from it.
      if (leg.pass) {
        const at = `plans.voyages[${v.id}].legs[${i}].pass`;
        if (leg.pass.kind !== 'fall') err(at, `unknown kind "${leg.pass.kind}"`);
        if (leg.edge || leg.via) err(at, 'a pass goes on a leg worked out live (from and to), not a stored edge or a flyby route');
        if (leg.to && !passPlanet(g.world, leg.to)) err(at, `a fall passes a low orbit under a moon, not ${leg.to}`);
        if ((leg.phases ?? []).length) err(at, "a pass has no stay: the train can't stop there, so nothing is done there");
        if (leg.pass.lineup !== 'best' && !((leg.pass.tof_d ?? 0) > 0)) err(at, 'tof_d must be more than 0 days (or a service\'s lineup: "best")');
        const next = v.legs[i + 1];
        if (!next) err(at, 'a pass needs a leg after it, leaving from it');
        else if (next.pass) err(at, 'two passes in a row');
        else if (next.edge || next.via || next.tof_d !== undefined) err(at, 'the leg after a pass is worked out live from it (from and to only)');
      }
      // A crossing on fixed dates (the leg optimizer's): a live leg, no flybys, a departure day and a positive trip time.
      if (leg.tof_d !== undefined) {
        if (leg.edge) err(`plans.voyages[${v.id}].legs[${i}].tof_d`, 'a crossing on fixed dates goes on a leg worked out live (from and to), not on a stored edge');
        if (leg.via) err(`plans.voyages[${v.id}].legs[${i}].tof_d`, 'a flyby route gives its trip times in tofs_d');
        if (!(leg.tof_d > 0)) err(`plans.voyages[${v.id}].legs[${i}].tof_d`, 'must be more than 0 days');
        if (leg.depart_d === undefined) err(`plans.voyages[${v.id}].legs[${i}].depart_d`, 'a crossing on fixed dates needs its departure day');
      }
      if (leg.revs !== undefined) {
        if (leg.tof_d === undefined) err(`plans.voyages[${v.id}].legs[${i}].revs`, 'phasing loops go with a crossing on fixed dates (tof_d)');
        if (!Number.isInteger(leg.revs) || leg.revs < 0 || leg.revs > 10) err(`plans.voyages[${v.id}].legs[${i}].revs`, 'must be a whole number of loops, 0 to 10');
      }
      // An arrival in pieces (the leg optimizer's): each a known kind, on a known kind of drive, Δv not negative.
      if (leg.arrival) {
        if (leg.via) err(`plans.voyages[${v.id}].legs[${i}].arrival`, 'a leg has a flyby route or an arrival in pieces, not both');
        leg.arrival.pieces.forEach((p, k) => {
          const at = `plans.voyages[${v.id}].legs[${i}].arrival.pieces[${k}]`;
          if (!['capture', 'tour', 'aerocapture', 'spiral', 'burn', 'coast'].includes(p.kind)) err(at, `unknown kind "${p.kind}"`);
          if (!['high', 'low', 'none'].includes(p.thrust)) err(at, `thrust must be high, low or none, not "${p.thrust}"`);
          if (!(p.dv_kms >= 0)) err(`${at}.dv_kms`, 'must be zero or more');
          if (p.kind === 'aerocapture' && !(p.entry_kms! > 0)) err(`${at}.entry_kms`, 'an aerocapture needs its entry speed');
          if (p.duty !== undefined && !(p.duty > 0 && p.duty <= 1)) err(`${at}.duty`, 'must be over 0 and at most 1');
        });
      }
      if (!leg.edge) {
        // A live leg: it names its two ends, and no variant (there is no stored edge to have one).
        for (const end of ['from', 'to'] as const) {
          const id = leg[end];
          if (!id) err(`plans.voyages[${v.id}].legs[${i}]`, `a leg needs an edge, or both its ends (from and to)`);
          else if (!nodes.has(id)) err(`plans.voyages[${v.id}].legs[${i}].${end}`, `unknown node "${id}"`);
        }
        if (leg.variant) err(`plans.voyages[${v.id}].legs[${i}].variant`, 'a leg with no edge has no variant');
        if (leg.via || leg.moon_out || leg.moon_in) {
          if (!leg.via) err(`plans.voyages[${v.id}].legs[${i}].via`, 'moon flybys go on a flyby route: give via (empty for none)');
        }
        if (leg.via) {
          // Flybys: planets, with a time for each part of the trip, and the day the route leaves.
          for (const b of leg.via) if (!g.world.bodies.some(x => x.id === b && x.parent === 'sun')) err(`plans.voyages[${v.id}].legs[${i}].via`, `"${b}" isn't a planet`);
          if (leg.tofs_d?.length !== leg.via.length + 1) err(`plans.voyages[${v.id}].legs[${i}].tofs_d`, `a leg with ${leg.via.length} flyb${leg.via.length === 1 ? 'y' : 'ies'} needs ${leg.via.length + 1} trip times`);
          if (leg.depart_d === undefined) err(`plans.voyages[${v.id}].legs[${i}].depart_d`, 'a route with flybys needs its departure day');
          for (const [k, node] of [['moon_out', leg.from], ['moon_in', leg.to]] as const) {
            const m = leg[k];
            if (!m) continue;
            const planetOfNodeId = (id?: Id) => { let b = g.world.bodies.find(x => x.id === g.world.nodes.find(n => n.id === id)?.body); while (b && b.parent && b.parent !== 'sun') b = g.world.bodies.find(x => x.id === b!.parent); return b?.id; };
            const mb = g.world.bodies.find(x => x.id === m);
            if (!mb || mb.parent !== planetOfNodeId(node)) err(`plans.voyages[${v.id}].legs[${i}].${k}`, `"${m}" isn't a moon of ${planetOfNodeId(node) ?? 'that planet'}`);
          }
        }
      } else {
        if (leg.via) err(`plans.voyages[${v.id}].legs[${i}].via`, 'flybys go on a leg worked out live (from and to), not on a stored edge');
        const e = edges.get(leg.edge);
        if (!e) err(`plans.voyages[${v.id}].legs[${i}].edge`, `unknown edge "${leg.edge}"`);
        else if (!e.variants.some(x => x.id === leg.variant)) err(`plans.voyages[${v.id}].legs[${i}].variant`, `edge ${e.id} has no variant "${leg.variant}"`);
        if (leg.from || leg.to) err(`plans.voyages[${v.id}].legs[${i}]`, 'a leg names an edge or its ends, not both');
      }
      if (leg.correction_mode) {
        const m = v.movers.flatMap(id => movers.get(id)?.modes ?? []).find(md => md.id === leg.correction_mode);
        if (!m) err(`plans.voyages[${v.id}].legs[${i}].correction_mode`, `the movers have no mode "${leg.correction_mode}"`);
        else if (!m.propellant || !m.isp_s) err(`plans.voyages[${v.id}].legs[${i}].correction_mode`, `mode "${m.id}" can't burn corrections (no propellant)`);
      }
      for (const ph of leg.phases ?? []) if (ph.type === 'stay' && !nodes.has(ph.node)) err(`plans.voyages[${v.id}].legs[${i}]`, `stay at unknown node "${ph.node}"`);
    });
  }

  // --- snapshot ---
  for (const m of s.movers) if (typeof m.owner !== 'string' || !m.owner) err(`snapshot.movers[${m.id}].owner`, 'every mover needs an owner ("player" for your own)');
  for (const c of s.cars) if (typeof c.owner !== 'string' || !c.owner) err(`snapshot.cars[${c.id}].owner`, 'every car needs an owner ("player" for your own)');
  for (const m of s.movers) if (!movers.has(m.class)) err(`snapshot.movers[${m.id}].class`, `unknown mover class "${m.class}"`);
  const dupes = (list: { id: Id }[], where: string) => { const seen = new Set<Id>(); for (const x of list) { if (seen.has(x.id)) err(`snapshot.${where}[${x.id}]`, `two ${where} with the id ${x.id}`); seen.add(x.id); } };
  dupes(s.movers, 'movers');
  dupes(s.cars, 'cars');
  for (const car of s.cars) { const on = (car.at as { mover?: Id }).mover; if (on && !s.movers.some(m => m.id === on)) err(`snapshot.cars[${car.id}].at`, `no mover ${on} to be coupled to`); }
  for (const car of s.cars) {
    if (!cars.has(car.type)) err(`snapshot.cars[${car.id}].type`, `unknown car type "${car.type}"`);
    for (const k of Object.keys(car.contents)) if (!cargo.has(k)) err(`snapshot.cars[${car.id}].contents`, `unknown cargo "${k}"`);
  }
  // A coupled car fits its mover's couplers: all its cars placed at once, each on a coupler that takes its size.
  for (const m of s.movers) {
    const cls = movers.get(m.class);
    // Docked craft count as cars on its couplers of their size.
    const on = [...s.cars.filter(c => (c.at as { mover?: Id }).mover === m.id), ...s.movers.filter(x => (x.at as { docked?: Id }).docked === m.id).map(x => ({ id: x.id, type: x.class }))];
    if (!cls || !on.length) continue;
    const slots = slotsOf(cls);
    if (on.length > cls.max_cars) err(`snapshot.movers[${m.id}]`, `${on.length} cars coupled, but a ${cls.name} takes ${cls.max_cars}`);
    const sizes: CouplerSize[] = [];
    for (const c of on) {
      const t = cars.get(c.type) ?? craftType(g.catalog, c.type);
      if (!t) continue;
      const size = t.coupler ?? 'standard';
      sizes.push(size);
      if (!accepts(slots, size)) err(`snapshot.cars[${c.id}].at`, size === 'extra_small' ? `a hardpoint car can't mount on ${m.id}, which has no hardpoints` : `a ${size.replace('_', '-')} car can't be coupled to ${m.id}, which has no couplers that take ${size.replace('_', '-')} cars`);
    }
    if (on.length <= cls.max_cars && !canPlace(slots, sizes.filter(z => accepts(slots, z)))) err(`snapshot.movers[${m.id}]`, `its cars don't all fit a ${cls.name}'s couplers (${couplerCounts(couplersOf(cls))})`);
  }
  // A docked craft: docked to a mover there is, carried on a coupler of its own size (a craft has one).
  for (const m of s.movers) {
    const h = (m.at as { docked?: unknown }).docked;
    if (h === undefined) continue;
    const host = s.movers.find(x => x.id === h);
    const cls = movers.get(m.class);
    if (!host) err(`snapshot.movers[${m.id}].at`, `no mover "${String(h)}" to be docked to`);
    else if (host.id === m.id || (host.at as { docked?: unknown }).docked !== undefined) err(`snapshot.movers[${m.id}].at`, `can't dock to ${host.id}, which is itself docked or the craft itself`);
    if (cls && !cls.coupler) err(`snapshot.movers[${m.id}].at`, `a ${cls.name} can't dock: it has no coupler of its own (a small craft has "coupler")`);
  }
  // No car in abeyance: a car is coupled to a mover, or stands in the yard of a station on a surface.
  for (const car of s.cars) {
    const node = (car.at as { node?: Id }).node;
    if (typeof node === 'string' && !storeStructures(g, node).length) err(`snapshot.cars[${car.id}].at`, `a car can't be left on its own at ${node}: couple it to a mover (a station's parking couplers, or a ship's)`);
  }
  // What a car holds fits it: cargo it can hold, within its tonnes and berths.
  for (const car of s.cars) {
    const t = cars.get(car.type);
    if (!t) continue;
    const groups = g.catalog.class_groups ?? {};
    let tonnes = 0, people = 0;
    for (const [k, q] of Object.entries(car.contents)) {
      const ct = g.catalog.cargo_types.find(c => c.id === k);
      if (!ct || !q) continue;
      if (ct.class === 'crew') { people += q; continue; }
      tonnes += q;
      const ok = (t.holds ?? []).some(h => h === k || h === ct.class || (groups[h] ?? []).includes(k) || (groups[h] ?? []).includes(ct.class));
      if (!ok) err(`snapshot.cars[${car.id}].contents`, `a ${t.name ?? t.id} can't hold ${ct.name ?? k}`);
    }
    if (tonnes > (t.capacity_t ?? 0) + 1e-9) err(`snapshot.cars[${car.id}].contents`, `${tonnes} t in a ${t.name ?? t.id} that holds ${t.capacity_t ?? 0} t`);
    if (people > (t.capacity_persons ?? 0)) err(`snapshot.cars[${car.id}].contents`, `${people} people in a ${t.name ?? t.id} with ${t.capacity_persons ?? 0} berths`);
  }
  for (const [node, stock] of Object.entries(s.stocks)) {
    if (!nodes.has(node)) err(`snapshot.stocks[${node}]`, `unknown node "${node}"`);
    for (const k of Object.keys(stock)) if (!cargo.has(k)) err(`snapshot.stocks[${node}]`, `unknown cargo "${k}"`);
    // Only a station stores cargo; elsewhere only scoopable cargo (ore) can lie loose.
    const station = stationAt(g, node);
    if (isInSpace(w, node) && Object.values(stock).some(q => q) && !w.structures.some(x => x.node === node && x.hypothetical)) err(`snapshot.stocks[${node}]`, `${node} is in space, where a store is a station's cars: this stock belongs in them`);
    const loose = Object.entries(stock).filter(([k, q]) => q && !g.catalog.cargo_types.find(c => c.id === k)?.tags?.includes('scoopable')).map(([k]) => k);
    if (!station && loose.length) warn(`snapshot.stocks[${node}]`, `${node} isn't a station, so nothing but scoopable cargo can be stored there (${loose.join(', ')})`);
  }
  for (const id of Object.keys(s.structures)) {
    const st = structures.get(id);
    if (!st) err(`snapshot.structures[${id}]`, `unknown structure "${id}"`);
    else if (st.hypothetical) err(`snapshot.structures[${id}]`, 'a hypothetical structure has no status in the snapshot');
  }
  for (const r of s.requests ?? []) {
    if (!nodes.has(r.node)) err(`snapshot.requests[${r.id}].node`, `unknown node "${r.node}"`);
    for (const k of Object.keys(r.needs)) if (!cargo.has(k)) err(`snapshot.requests[${r.id}].needs`, `unknown cargo "${k}"`);
    if (r.on_fulfil?.build && !facilities.has(r.on_fulfil.build)) err(`snapshot.requests[${r.id}].on_fulfil`, `unknown facility type "${r.on_fulfil.build}"`);
  }
  return issues;
}
