import type { CarType, Catalog, Game, Id, MoverClass, Op, StayPhase, Voyage, World } from '../data/schema';
import type { PhysicsModel, TransferCost } from '../model/model';

// Walks a voyage segment by segment: stack mass, Δv from the physics model,
// propellant drawn from tenders (in consist order) then mover tanks, and the
// operations at each stay. Produces the rows a voyage overview draws, plus
// problems. Implements the rulebook's level-0 rules for mass and propellant.

export const G0_KMS = 0.00980665; // km/s per second of Isp

export type RowKind = 'stay' | 'departure' | 'transit' | 'arrival' | 'local';

export interface Row {
  kind: RowKind;
  label: string;
  day: number; // day the phase starts
  durationD: number;
  waitD?: number; // days waited for a launch window before this phase
  dvOwn: number;
  dvExt: number;
  propUsed: number;
  massAfter: number;
  propLeft: Record<Id, number>; // by propellant, tanks + tenders
  notes: string[];
}

export interface WalkResult {
  voyage: Id;
  rows: Row[];
  problems: string[];
  hypotheticals: string[];
  viable: boolean; // no problems
  activatable: boolean; // viable and nothing hypothetical
  totals: { dvOwn: number; dvExt: number; propUsed: number; days: number };
}

interface Car { type: CarType; contents: Record<Id, number> }
interface Tank { mover: number; mode: Id; propellant: Id; capacity: number; amount: number }

const r1 = (x: number) => Math.round(x * 10) / 10;

class Stack {
  movers: MoverClass[];
  cars: Car[];
  tanks: Tank[];
  private catalog: Catalog;
  constructor(movers: MoverClass[], cars: Car[], catalog: Catalog, tanksFull: boolean) {
    this.movers = movers;
    this.cars = cars;
    this.catalog = catalog;
    this.tanks = [];
    movers.forEach((m, i) => m.modes.forEach(md => {
      if (md.propellant && md.tank_t) this.tanks.push({ mover: i, mode: md.id, propellant: md.propellant, capacity: md.tank_t, amount: tanksFull ? md.tank_t : 0 });
    }));
  }
  cargoMass(contents: Record<Id, number>) {
    let t = 0;
    for (const [k, q] of Object.entries(contents)) {
      const ct = this.catalog.cargo_types.find(c => c.id === k);
      t += ct?.class === 'crew' ? q * (ct.t_per_unit ?? 0.1) : q;
    }
    return t;
  }
  mass() {
    let m = 0;
    for (const mv of this.movers) m += mv.dry_t;
    for (const t of this.tanks) m += t.amount;
    for (const c of this.cars) m += c.type.dry_t + this.cargoMass(c.contents);
    return m;
  }
  propLeft(): Record<Id, number> {
    const out: Record<Id, number> = {};
    for (const t of this.tanks) out[t.propellant] = (out[t.propellant] ?? 0) + t.amount;
    for (const c of this.cars) if (c.type.kind === 'tender') for (const [k, q] of Object.entries(c.contents)) out[k] = (out[k] ?? 0) + q;
    return out;
  }
  /** Burn dv with a mode. Returns propellant used and any shortfall. */
  burn(dv: number, modeId: Id): { used: number; short: number; propellant?: Id } {
    const mode = this.movers.flatMap(m => m.modes).find(md => md.id === modeId);
    if (!mode || !mode.isp_s || !mode.propellant || dv <= 0) return { used: 0, short: 0 };
    const ve = mode.isp_s * G0_KMS;
    let need = this.mass() * (1 - Math.exp(-dv / ve));
    const want = need;
    for (const c of this.cars) {
      if (c.type.kind !== 'tender' || c.type.holds?.[0] !== mode.propellant) continue;
      const take = Math.min(need, c.contents[mode.propellant] ?? 0);
      c.contents[mode.propellant] = (c.contents[mode.propellant] ?? 0) - take;
      need -= take;
    }
    for (const t of this.tanks) {
      if (t.mode !== modeId) continue;
      const take = Math.min(need, t.amount);
      t.amount -= take;
      need -= take;
    }
    return { used: want - need, short: need, propellant: mode.propellant };
  }
  hasAeroshell() { return this.cars.some(c => c.type.kind === 'aeroshell') }
}

type StockMap = Record<Id, Record<Id, number>>; // Infinity = unlimited

function stockCopy(g: Game): StockMap {
  const out: StockMap = {};
  for (const [node, st] of Object.entries(g.snapshot.stocks)) {
    out[node] = {};
    for (const [k, v] of Object.entries(st)) out[node][k] = typeof v === 'number' ? v : Infinity;
  }
  return out;
}

function holdsCargo(car: CarType, cargoId: Id, catalog: Catalog): boolean {
  const ct = catalog.cargo_types.find(c => c.id === cargoId);
  if (!ct) return false;
  const groups = catalog.class_groups ?? {};
  return (car.holds ?? []).some(h => h === cargoId || h === ct.class || (groups[h] ?? []).includes(cargoId) || (groups[h] ?? []).includes(ct.class));
}

function nodeIsHypothetical(world: World, node: Id): string | null {
  const n = world.nodes.find(x => x.id === node);
  if (n?.hypothetical) return `node ${node}`;
  const depots = world.structures.filter(s => s.node === node);
  const real = depots.filter(s => !s.hypothetical);
  const hyp = depots.filter(s => s.hypothetical);
  if (real.length === 0 && hyp.length > 0) return hyp.map(s => `structure ${s.id}`).join(', ');
  return null;
}

export function walk(game: Game, model: PhysicsModel, voyage: Voyage): WalkResult {
  const { catalog, world } = game;
  const problems: string[] = [];
  const hyps = new Set<string>();
  const rows: Row[] = [];

  const movers = voyage.movers.map(id => {
    const m = catalog.mover_classes.find(x => x.id === id);
    if (!m) throw new Error(`unknown mover class ${id}`);
    return m;
  });
  const carType = (id: Id) => {
    const c = catalog.car_types.find(x => x.id === id);
    if (!c) throw new Error(`unknown car type ${id}`);
    return c;
  };
  const start = voyage.start ?? { node: world.edges.find(e => e.id === voyage.legs[0]?.edge)?.from ?? '', day: 0 };
  // Tenders with no contents given start full when tanks are full (the default).
  const cars: Car[] = voyage.consist.map((id, i) => {
    const type = carType(id);
    const given = start.contents?.[i];
    const contents = given ? { ...given } : type.kind === 'tender' && start.tanks !== 'empty' ? { [type.holds![0]]: type.capacity_t ?? 0 } : {};
    return { type, contents };
  });
  const stack = new Stack(movers, cars, catalog, start.tanks !== 'empty');
  const stocks = stockCopy(game);
  const maxCars = movers.reduce((a, m) => a + m.max_cars, 0);
  const primary = movers[0]?.modes.find(m => m.primary)?.id ?? movers[0]?.modes[0]?.id;
  let day = start.day;

  const checkCars = (where: string) => {
    if (stack.cars.length > maxCars) problems.push(`${where}: ${stack.cars.length} cars but the movers can take only ${maxCars}`);
  };
  checkCars('start');

  const push = (kind: RowKind, label: string, durationD: number, dvOwn: number, dvExt: number, propUsed: number, notes: string[], waitD?: number) => {
    const left = stack.propLeft();
    for (const k of Object.keys(left)) left[k] = r1(left[k]);
    rows.push({ kind, label, day, durationD, waitD, dvOwn, dvExt, propUsed: r1(propUsed), massAfter: r1(stack.mass()), propLeft: left, notes });
  };

  const doBurn = (label: string, dv: number, mode: Id) => {
    const b = stack.burn(dv, mode);
    if (b.short > 1e-6) problems.push(`${label}: short by ${r1(b.short)} t of ${b.propellant} (needs ${r1(b.used + b.short)} t)`);
    return b.used;
  };

  const runStay = (st: StayPhase, label: string) => {
    const notes: string[] = [];
    const node = st.node;
    stocks[node] ??= {};
    const stock = stocks[node];
    const ops = st.ops ?? [];
    const when = (o: Op) => o.at ?? (['unload', 'deliver', 'decouple', 'deploy'].includes(o.op) ? 'start' : 'end');
    const ordered = [...ops.filter(o => when(o) === 'start'), ...ops.filter(o => when(o) === 'end')];
    for (const o of ordered) {
      const carIdx = typeof o.car === 'number' ? o.car : -1;
      const car = carIdx >= 0 ? stack.cars[carIdx] : undefined;
      if (o.op === 'load' && car && o.cargo) {
        if (!holdsCargo(car.type, o.cargo, catalog)) { problems.push(`${label}: car ${carIdx} (${car.type.id}) can't hold ${o.cargo}`); continue; }
        const room = (car.type.capacity_t ?? 0) - stack.cargoMass(car.contents);
        const want = o.qty === 'fill' || o.qty === undefined ? room : Number(o.qty);
        const have = stock[o.cargo] ?? 0;
        if (want > room + 1e-9) problems.push(`${label}: ${want} t of ${o.cargo} doesn't fit car ${carIdx} (room ${r1(room)} t)`);
        const q = Math.min(want, room, have);
        if (q < want - 1e-9) problems.push(`${label}: only ${r1(have)} t of ${o.cargo} in stock at ${node}`);
        car.contents[o.cargo] = (car.contents[o.cargo] ?? 0) + q;
        stock[o.cargo] = have - q;
        notes.push(`load ${r1(q)} t ${o.cargo}`);
        const h = nodeIsHypothetical(world, node); if (h) hyps.add(h);
      } else if ((o.op === 'unload' || o.op === 'deliver') && car) {
        const keys = o.cargo ? [o.cargo] : Object.keys(car.contents);
        for (const k of keys) {
          const have = car.contents[k] ?? 0;
          const q = o.qty === 'all' || o.qty === undefined ? have : Math.min(Number(o.qty), have);
          car.contents[k] = have - q;
          if (o.op === 'unload') stock[k] = (stock[k] ?? 0) + q;
          notes.push(`${o.op === 'deliver' ? `deliver to ${o.request}` : 'unload'} ${r1(q)} t ${k}`);
        }
      } else if (o.op === 'refuel') {
        const target = o.target ?? 'all';
        let budget = typeof o.qty === 'number' ? o.qty : Infinity;
        let total = 0;
        const fill = (prop: Id, room: number, apply: (q: number) => void) => {
          const have = stock[prop] ?? 0;
          const q = Math.min(room, have, budget);
          if (q <= 0) return;
          apply(q);
          stock[prop] = have - q;
          budget -= q;
          total += q;
        };
        if (target !== 'tenders') for (const t of stack.tanks) fill(t.propellant, t.capacity - t.amount, q => { t.amount += q });
        if (target !== 'tanks') for (const c of stack.cars) {
          if (c.type.kind !== 'tender') continue;
          const prop = c.type.holds![0];
          fill(prop, (c.type.capacity_t ?? 0) - (c.contents[prop] ?? 0), q => { c.contents[prop] = (c.contents[prop] ?? 0) + q });
        }
        notes.push(`refuel ${r1(total)} t`);
        if (total > 0) { const h = nodeIsHypothetical(world, node); if (h) hyps.add(h); }
      } else if (o.op === 'couple' && o.car_type) {
        stack.cars.push({ type: carType(o.car_type), contents: {} });
        notes.push(`couple ${o.car_type}`);
        checkCars(label);
      } else if (o.op === 'decouple' && car) {
        stack.cars.splice(carIdx, 1);
        notes.push(`leave ${car.type.id}`);
      } else {
        notes.push(`${o.op} (not simulated yet)`);
      }
    }
    push('stay', label, st.duration_d, 0, 0, 0, notes);
    day += st.duration_d;
  };

  voyage.legs.forEach((leg, li) => {
    const edge = world.edges.find(e => e.id === leg.edge);
    if (!edge) { problems.push(`leg ${li + 1}: unknown edge ${leg.edge}`); return; }
    if (edge.hypothetical) hyps.add(`edge ${edge.id}`);
    const mode = leg.mode ?? primary!;
    const modeObj = movers.flatMap(m => m.modes).find(m => m.id === mode);
    const phases = leg.phases ?? [{ type: 'transfer' as const }];
    const hasMarker = phases.some(p => p.type === 'transfer');
    const list = hasMarker ? phases : (() => {
      const i = phases.findIndex(p => p.type === 'stay');
      return i === -1 ? [{ type: 'transfer' as const }, ...phases] : [...phases.slice(0, i + 1), { type: 'transfer' as const }, ...phases.slice(i + 1)];
    })();

    for (const ph of list) {
      if (ph.type === 'stay') { runStay(ph, `stay ${ph.node}`); continue; }
      const cost: TransferCost = model.transfer(edge.id, leg.variant, Math.max(day, leg.depart_d ?? day));
      const wait = cost.departDay - day;
      day = cost.departDay;
      const lowMode = modeObj && (modeObj.kind === 'ion' || modeObj.kind === 'sail');
      if (cost.thrust === 'low' && !lowMode) problems.push(`leg ${li + 1} (${edge.id}): the ${leg.variant} variant needs a low-thrust mode, not ${mode}`);
      if (cost.thrust === 'high' && lowMode) problems.push(`leg ${li + 1} (${edge.id}): the ${leg.variant} variant needs a high-thrust mode, not ${mode}`);
      const offNote = cost.offOptimumDays ? [`${cost.offOptimumDays} d off optimum`] : [];
      if (cost.kind === 'local') {
        const used = doBurn(`${edge.id} burn`, cost.departureKms, mode);
        push('local', `${edge.from} → ${edge.to}`, cost.tripDays, cost.departureKms, 0, used, offNote, wait || undefined);
        day += cost.tripDays;
      } else {
        const u1 = doBurn(`${edge.id} departure`, cost.departureKms, mode);
        push('departure', `leave ${edge.from}`, 0, cost.departureKms, 0, u1, offNote, wait || undefined);
        const u2 = doBurn(`${edge.id} corrections`, cost.transitKms, mode);
        push('transit', `${edge.from} → ${edge.to}`, cost.tripDays, cost.transitKms, 0, u2, []);
        day += cost.tripDays;
        const aero = stack.hasAeroshell() ? Math.min(cost.aerocaptureKms, cost.arrivalKms) : 0;
        const own = Math.max(0, cost.arrivalKms - aero);
        const u3 = doBurn(`${edge.id} arrival`, own, mode);
        push('arrival', `arrive ${edge.to}`, 0, r1(own), aero, u3, aero ? ['aerocapture'] : []);
      }
    }
  });

  const totals = {
    dvOwn: r1(rows.reduce((a, r) => a + r.dvOwn, 0)),
    dvExt: r1(rows.reduce((a, r) => a + r.dvExt, 0)),
    propUsed: r1(rows.reduce((a, r) => a + r.propUsed, 0)),
    days: day - start.day,
  };
  const hypotheticals = [...hyps];
  return { voyage: voyage.id, rows, problems, hypotheticals, viable: problems.length === 0, activatable: problems.length === 0 && hypotheticals.length === 0, totals };
}
