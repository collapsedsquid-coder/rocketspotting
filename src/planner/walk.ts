import type { CarType, Catalog, Game, Id, MoverClass, Op, StayPhase, Voyage, World } from '../data/schema';
import type { PhysicsModel, TransferCost } from '../model/model';
import { placeTransfer, structureProblems } from '../data/voyage';
import { fmtMass } from '../format';

// Walks a voyage segment by segment: stack mass, Δv from the physics model,
// propellant drawn from tenders (in consist order) then mover tanks, and the
// operations at each stay. Implements the rulebook's level-0 rules.
//
// A plan is walked twice (rulebook, Viability):
//  - hardware: every refuel and load gets what it asks for. Problems here block activation.
//  - stock: against today's stocks. A fuel shortfall means that leg will scrub (warning, needs
//    confirmation); a cargo shortfall just means less is carried (note).

export const G0_KMS = 0.00980665; // km/s per second of Isp

export type RowKind = 'stay' | 'departure' | 'transit' | 'arrival' | 'flyby' | 'local';
export type WalkMode = 'hardware' | 'stock';
export type ProblemKind = 'hardware' | 'fuel' | 'cargo';

/** One line of a mass breakdown: a mover class (dry), a thing carried (with the payload itself in contents), or a car that carries nothing. */
export interface MassPart { label: string; t: number; contents?: Record<Id, number> }

export interface Problem { kind: ProblemKind; message: string }

export interface Row {
  kind: RowKind;
  label: string;
  day: number; // day the phase starts
  durationD: number;
  waitD?: number; // days waited for a launch window: on a stay, the part of it spent waiting; on a departure, the wait before it
  dvOwn: number;
  dvExt: number;
  propUsed: number; // total, all propellants
  propUsedBy: Record<Id, number>; // by propellant
  massAfter: number;
  propLeft: Record<Id, number>; // by propellant, tanks + tenders
  massParts: MassPart[]; // what the mass after is made of
  notes: string[];
  scrub?: boolean; // in a stock walk: this burn would scrub its leg
  orders?: string[]; // standing orders shown on a row (a loop's closing row: the shared stay's orders)
}

export interface WalkResult {
  voyage: Id;
  mode: WalkMode;
  rows: Row[];
  problems: Problem[];
  hypotheticals: string[];
  totals: { dvOwn: number; dvExt: number; propUsed: number; propUsedBy: Record<Id, number>; days: number };
}

export type PlanStatus = 'blocked' | 'confirm' | 'ok';

export interface PlanCheck {
  voyage: Id;
  structure: string[];
  hardware: WalkResult;
  stock: WalkResult;
  hardwareProblems: string[]; // block activation
  fuelWarnings: string[]; // legs that will scrub: confirm before activating
  cargoNotes: string[]; // less cargo than asked: no confirmation
  hypotheticals: string[]; // draft only
  status: PlanStatus;
  activatable: boolean; // not blocked and nothing hypothetical (may still need confirmation)
}

interface Car { type: CarType; contents: Record<Id, number> }
interface Tank { mover: number; mode: Id; propellant: Id; capacity: number; amount: number }

const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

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
  /** Propellant a mode can draw on: matching tenders plus that mode's tanks. */
  availableFor(modeId: Id): number {
    const mode = this.movers.flatMap(m => m.modes).find(md => md.id === modeId);
    if (!mode?.propellant) return 0;
    let t = 0;
    for (const c of this.cars) if (c.type.kind === 'tender' && c.type.holds?.[0] === mode.propellant) t += c.contents[mode.propellant] ?? 0;
    for (const tk of this.tanks) if (tk.mode === modeId) t += tk.amount;
    return t;
  }
  /**
   * What it takes to carry each thing: movers dry, then for each propellant or cargo the
   * tonnes it costs to carry (contents plus the dry mass of the cars holding it; a mover's own
   * tanks add only their contents). Cars that hold nothing (aeroshells, instrument pods) are
   * listed by what they are. A car holding several kinds splits its dry mass by content.
   */
  breakdown(): MassPart[] {
    const order: string[] = [];
    const parts = new Map<string, MassPart>();
    const add = (key: string, label: string, t: number, cargo?: Id, q?: number) => {
      let p = parts.get(key);
      if (!p) { p = { label, t: 0 }; parts.set(key, p); order.push(key); }
      p.t += t;
      if (cargo !== undefined) p.contents = { ...p.contents, [cargo]: (p.contents?.[cargo] ?? 0) + (q ?? 0) };
    };
    const name = (id: Id) => this.catalog.cargo_types.find(c => c.id === id)?.abbr ?? id;
    const counts = new Map<MoverClass, number>();
    for (const m of this.movers) counts.set(m, (counts.get(m) ?? 0) + 1);
    for (const [m, n] of counts) add(`mover:${m.id}`, n > 1 ? `${n} × ${m.name}` : m.name, m.dry_t * n);
    for (const t of this.tanks) if (t.amount > 1e-9) add(`cargo:${t.propellant}`, name(t.propellant), t.amount, t.propellant, t.amount);
    for (const c of this.cars) {
      const items = Object.entries(c.contents).filter(([, q]) => q > 1e-9);
      if (items.length) {
        const total = items.reduce((a, [k, q]) => a + this.cargoMass({ [k]: q }), 0);
        for (const [k, q] of items) {
          const m = this.cargoMass({ [k]: q });
          add(`cargo:${k}`, name(k), m + c.type.dry_t * (m / total), k, m); // contents in tonnes (crew converted)
        }
      } else if (c.type.kind === 'tender' && c.type.holds?.[0]) {
        add(`cargo:${c.type.holds[0]}`, name(c.type.holds[0]), c.type.dry_t, c.type.holds[0], 0);
      } else {
        const what = (c.type.equipment?.[0] ?? (c.type.holds?.length ? `empty ${c.type.id}` : c.type.id)).replace(/_/g, ' ');
        add(`car:${what}`, what, c.type.dry_t);
      }
    }
    return order.map(k => { const p = parts.get(k)!; return { ...p, t: r3(p.t), contents: p.contents && Object.fromEntries(Object.entries(p.contents).map(([k2, q]) => [k2, r3(q)])) }; });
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
  const here = world.structures.filter(s => s.node === node);
  const hyp = here.filter(s => s.hypothetical);
  if (hyp.length > 0 && hyp.length === here.length) return hyp.map(s => `structure ${s.id}`).join(', ');
  return null;
}

/** A stay operation in words, as ordered rather than as carried out. */
export function describeOp(o: Op, catalog: Catalog): string {
  const nm = (id?: Id) => (id && catalog.cargo_types.find(c => c.id === id)?.abbr) || id;
  const car = typeof o.car === 'number' ? `car ${o.car}` : o.car === 'hold' ? 'the hold' : 'a car';
  switch (o.op) {
    case 'load': return `load ${o.qty === undefined || o.qty === 'fill' ? 'a full load of' : fmtMass(Number(o.qty))} ${nm(o.cargo)} into ${car}`;
    case 'unload': return `unload ${o.qty === undefined || o.qty === 'all' ? 'all' : fmtMass(Number(o.qty))} ${o.cargo ? nm(o.cargo) : 'cargo'} from ${car}`;
    case 'deliver': return `deliver ${o.cargo ? nm(o.cargo) : 'cargo'} from ${car} to ${o.request}`;
    case 'refuel': return `refuel${typeof o.qty === 'number' ? ` up to ${fmtMass(o.qty)}` : ''}${o.target && o.target !== 'all' ? ` (${o.target} only)` : ''}`;
    case 'couple': return `couple a ${o.car_type}`;
    case 'decouple': return `leave ${car}`;
    default: return o.op.replace(/_/g, ' ');
  }
}

export function walk(game: Game, model: PhysicsModel, voyage: Voyage, mode: WalkMode = 'stock'): WalkResult {
  const { catalog, world } = game;
  const problems: Problem[] = [];
  const hyps = new Set<string>();
  const rows: Row[] = [];
  const hw = (message: string) => problems.push({ kind: 'hardware', message });
  const nm = (id: Id | undefined) => (id && catalog.cargo_types.find(c => c.id === id)?.abbr) || id;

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
  const assumed = voyage.assumed ?? {};
  const tanksFull = assumed.tanks !== 'empty';
  // Tenders with no contents given start full when tanks are full (the default).
  const cars: Car[] = voyage.consist.map((id, i) => {
    const type = carType(id);
    const given = assumed.contents?.[i];
    const contents = given ? { ...given } : type.kind === 'tender' && tanksFull ? { [type.holds![0]]: type.capacity_t ?? 0 } : {};
    return { type, contents };
  });
  const stack = new Stack(movers, cars, catalog, tanksFull);
  const stocks = stockCopy(game);
  const maxCars = movers.reduce((a, m) => a + m.max_cars, 0);
  const primary = movers[0]?.modes.find(m => m.primary)?.id ?? movers[0]?.modes[0]?.id;
  const startDay = assumed.day ?? game.snapshot.now_d;
  let day = startDay;
  let scrubAt = ''; // node of the stay the current leg departs from

  const checkCars = (where: string) => {
    if (stack.cars.length > maxCars) hw(`${where}: ${stack.cars.length} cars but the movers can take only ${maxCars}`);
  };
  checkCars('start');

  const push = (kind: RowKind, label: string, durationD: number, dvOwn: number, dvExt: number, used: { used: number; prop?: Id } | number, notes: string[], waitD?: number, scrub?: boolean) => {
    const propUsed = typeof used === 'number' ? used : used.used;
    const propUsedBy: Record<Id, number> = typeof used !== 'number' && used.prop && used.used > 0 ? { [used.prop]: r3(used.used) } : {};
    const left = stack.propLeft();
    for (const k of Object.keys(left)) left[k] = r3(left[k]);
    rows.push({ kind, label, day, durationD, waitD, dvOwn, dvExt, propUsed: r3(propUsed), propUsedBy, massAfter: r3(stack.mass()), propLeft: left, massParts: stack.breakdown(), notes, scrub });
  };

  // In a stock walk a shortfall means the leg scrubs and waits for fuel; the walk then carries
  // on as if the fuel arrived, so later legs are still checked.
  const doBurn = (label: string, legNo: number, edgeId: Id, dv: number, modeId: Id) => {
    const b = stack.burn(dv, modeId);
    let scrub = false;
    if (b.short > 1e-6) {
      if (mode === 'hardware') hw(`${label}: short by ${fmtMass(b.short)} of ${nm(b.propellant)} even with full tanks and tenders (needs ${fmtMass(b.used + b.short)})`);
      else {
        problems.push({ kind: 'fuel', message: `leg ${legNo} (${edgeId}) will scrub at ${scrubAt}: ${label} is short by ${fmtMass(b.short)} of ${nm(b.propellant)} with today's stock` });
        scrub = true;
      }
    }
    return { used: b.used + (mode === 'stock' ? b.short : 0), scrub, prop: b.propellant };
  };

  const runStay = (st: StayPhase, label: string) => {
    const notes: string[] = [];
    const node = st.node;
    scrubAt = node;
    stocks[node] ??= {};
    const stock = stocks[node];
    const have = (k: Id) => (mode === 'hardware' ? Infinity : stock[k] ?? 0);
    const take = (k: Id, q: number) => { if (mode === 'stock') stock[k] = (stock[k] ?? 0) - q; };
    const ops = st.ops ?? [];
    const when = (o: Op) => o.at ?? (['unload', 'deliver', 'decouple', 'deploy'].includes(o.op) ? 'start' : 'end');
    const ordered = [...ops.filter(o => when(o) === 'start'), ...ops.filter(o => when(o) === 'end')];
    for (const o of ordered) {
      const carIdx = typeof o.car === 'number' ? o.car : -1;
      const car = carIdx >= 0 ? stack.cars[carIdx] : undefined;
      if (o.op === 'load' && car && o.cargo) {
        if (!holdsCargo(car.type, o.cargo, catalog)) { hw(`${label}: car ${carIdx} (${car.type.id}) can't hold ${o.cargo}`); continue; }
        const room = (car.type.capacity_t ?? 0) - stack.cargoMass(car.contents);
        const want = o.qty === 'fill' || o.qty === undefined ? room : Number(o.qty);
        if (want > room + 1e-9) hw(`${label}: ${fmtMass(want)} of ${o.cargo} doesn't fit car ${carIdx} (room ${fmtMass(room)})`);
        const q = Math.min(want, room, have(o.cargo));
        if (q < Math.min(want, room) - 1e-9) problems.push({ kind: 'cargo', message: `${label}: only ${fmtMass(q)} of ${fmtMass(Math.min(want, room))} of ${o.cargo} in stock at ${node}; leaves with ${fmtMass(q)}` });
        car.contents[o.cargo] = (car.contents[o.cargo] ?? 0) + q;
        take(o.cargo, q);
        notes.push(`load ${fmtMass(q)} ${o.cargo}`);
        const h = nodeIsHypothetical(world, node); if (h) hyps.add(h);
      } else if ((o.op === 'unload' || o.op === 'deliver') && car) {
        const keys = o.cargo ? [o.cargo] : Object.keys(car.contents);
        for (const k of keys) {
          const inCar = car.contents[k] ?? 0;
          const q = o.qty === 'all' || o.qty === undefined ? inCar : Math.min(Number(o.qty), inCar);
          car.contents[k] = inCar - q;
          if (o.op === 'unload') stock[k] = (stock[k] ?? 0) + q;
          notes.push(q > 0 || o.qty !== 'all' && o.qty !== undefined
            ? `${o.op === 'deliver' ? `deliver to ${o.request}` : 'unload'} ${fmtMass(q)} ${k}`
            : `${o.op === 'deliver' ? 'deliver' : 'unload'} all ${k} (none aboard)`);
        }
      } else if (o.op === 'refuel') {
        const target = o.target ?? 'all';
        let budget = typeof o.qty === 'number' ? o.qty : Infinity;
        let total = 0;
        let wanted = 0;
        const fill = (prop: Id, room: number, apply: (q: number) => void) => {
          const want = Math.min(room, budget);
          wanted += want;
          const q = Math.min(want, have(prop));
          if (q <= 0) return;
          apply(q);
          take(prop, q);
          budget -= q;
          total += q;
        };
        if (target !== 'tenders') for (const t of stack.tanks) fill(t.propellant, t.capacity - t.amount, q => { t.amount += q });
        if (target !== 'tanks') for (const c of stack.cars) {
          if (c.type.kind !== 'tender') continue;
          const prop = c.type.holds![0];
          fill(prop, (c.type.capacity_t ?? 0) - (c.contents[prop] ?? 0), q => { c.contents[prop] = (c.contents[prop] ?? 0) + q });
        }
        notes.push(total < wanted - 1e-9 ? `refuel ${fmtMass(total)} of ${fmtMass(wanted)}` : `refuel ${fmtMass(total)}`);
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

  // Corrections use the most accurate drive that has enough propellant (ties: the leg's mode).
  // Δv is the edge's correction at accuracy 1 divided by the drive's accuracy. If no drive
  // has enough, the leg's own mode takes it (and comes up short).
  const pickCorrectionMode = (dv1: number, legMode: Id, chosen?: Id) => {
    const all = movers.flatMap(m => m.modes).filter(m => m.propellant && m.isp_s);
    const acc = (m: { accuracy?: number }) => m.accuracy ?? 1;
    // The player's choice wins, even a poor one; no fallback.
    const pick = chosen ? all.find(m => m.id === chosen) : undefined;
    if (pick) return { mode: pick, dv: dv1 / acc(pick), fallback: false, chosen: true };
    const ranked = [...all].sort((a, b) => acc(b) - acc(a) || (a.id === legMode ? -1 : b.id === legMode ? 1 : 0));
    for (const m of ranked) {
      const dv = dv1 / acc(m);
      const need = stack.mass() * (1 - Math.exp(-dv / (m.isp_s! * G0_KMS)));
      if (stack.availableFor(m.id) >= need - 1e-9) return { mode: m, dv, fallback: m !== ranked[0], chosen: false };
    }
    const m = all.find(x => x.id === legMode) ?? ranked[0];
    return { mode: m, dv: m ? dv1 / acc(m) : 0, fallback: true, chosen: false };
  };

  voyage.legs.forEach((leg, li) => {
    const edge = world.edges.find(e => e.id === leg.edge);
    if (!edge) { hw(`leg ${li + 1}: unknown edge ${leg.edge}`); return; }
    if (edge.hypothetical) hyps.add(`edge ${edge.id}`);
    if (!scrubAt) scrubAt = edge.from;
    const modeId = leg.mode ?? primary!;
    const modeObj = movers.flatMap(m => m.modes).find(m => m.id === modeId);
    const legNo = li + 1;

    for (const ph of placeTransfer(leg.phases, edge.to)) {
      if (ph.type === 'stay') { runStay(ph, `stay ${ph.node}`); continue; }
      const cost: TransferCost = model.transfer(edge.id, leg.variant, Math.max(day, leg.depart_d ?? day));
      const wait = cost.departDay - day;
      day = cost.departDay;
      // Waiting for a window is shown as a longer stay before the departure.
      const prev = rows[rows.length - 1];
      if (wait > 0 && prev?.kind === 'stay') {
        prev.durationD += wait;
        prev.waitD = (prev.waitD ?? 0) + wait;
        prev.notes.push(`incl. ${wait.toLocaleString('en-US')} d waiting for the window`);
      }
      const lowMode = modeObj && (modeObj.kind === 'ion' || modeObj.kind === 'sail');
      if (cost.thrust === 'low' && !lowMode) hw(`leg ${legNo} (${edge.id}): the ${leg.variant} variant needs a low-thrust mode, not ${modeId}`);
      if (cost.thrust === 'high' && lowMode) hw(`leg ${legNo} (${edge.id}): the ${leg.variant} variant needs a high-thrust mode, not ${modeId}`);
      const offNote = cost.offOptimumDays ? [`${cost.offOptimumDays} d off optimum`] : [];
      if (cost.kind === 'local') {
        const before = stack.mass();
        const b = doBurn(`${edge.id} burn`, legNo, edge.id, cost.departureKms, modeId);
        // A low-thrust spiral takes at least Δv × mass ÷ thrust (average mass over the burn).
        let trip = cost.tripDays;
        const notes = [...offNote];
        if (cost.thrust === 'low' && modeObj?.thrust_kn) {
          const thrustN = modeObj.thrust_kn * 1000 * movers.filter(m => m.modes.some(md => md.id === modeId)).length;
          const avgKg = ((before + stack.mass()) / 2) * 1000;
          const byThrust = Math.ceil((cost.departureKms * 1000 * avgKg) / thrustN / 86400);
          if (byThrust > trip) { notes.push(`spiral time set by thrust: ${byThrust.toLocaleString('en-US')} d`); trip = byThrust; }
        }
        if (b.scrub) notes.push('scrub: waits for fuel');
        push('local', `${edge.from} → ${edge.to}`, trip, cost.departureKms, 0, b, notes, wait || undefined, b.scrub);
        day += trip;
      } else {
        const b1 = doBurn(`${edge.id} departure`, legNo, edge.id, cost.departureKms, modeId);
        push('departure', `leave ${edge.from}`, 0, cost.departureKms, 0, b1, b1.scrub ? [...offNote, 'scrub: waits for fuel'] : offNote, wait || undefined, b1.scrub);
        const c = pickCorrectionMode(cost.transitKms, modeId, leg.correction_mode);
        const b2 = doBurn(`${edge.id} corrections`, legNo, edge.id, c.dv, c.mode.id);
        const cNotes = c.dv > 0 ? [`corrections on ${c.mode.id}${c.chosen ? ' (chosen)' : c.fallback ? ' (fallback)' : ''}, accuracy ${c.mode.accuracy ?? 1}`] : [];
        push('transit', `${edge.from} → ${edge.to}`, cost.tripDays, r3(c.dv), 0, b2, b2.scrub ? [...cNotes, 'scrub: waits for fuel'] : cNotes, undefined, b2.scrub);
        day += cost.tripDays;
        if (cost.flyby) {
          const body = world.nodes.find(n => n.id === edge.to)?.body ?? edge.to;
          push('flyby', `fly by ${body}`, 0, 0, 0, 0, ['one-way: the voyage ends here']);
          scrubAt = edge.to;
          continue;
        }
        const aero = stack.hasAeroshell() ? Math.min(cost.aerocaptureKms, cost.arrivalKms) : 0;
        const own = Math.max(0, cost.arrivalKms - aero);
        const b3 = doBurn(`${edge.id} arrival`, legNo, edge.id, own, modeId);
        const notes = [...(aero ? ['aerocapture'] : []), ...(b3.scrub ? ['scrub: waits for fuel'] : [])];
        push('arrival', `arrive ${edge.to}`, 0, r1(own), aero, b3, notes, undefined, b3.scrub);
      }
      scrubAt = edge.to;
    }
  });

  if (voyage.closing === 'opening') {
    const open = voyage.legs[0]?.phases?.[0];
    push('stay', `back to opening stay${open?.type === 'stay' ? ` (${open.node})` : ''}`, 0, 0, 0, 0, ['next run starts here']);
    if (open?.type === 'stay' && open.ops?.length) rows[rows.length - 1].orders = open.ops.map(o => describeOp(o, catalog));
  }

  const totals = {
    dvOwn: r1(rows.reduce((a, r) => a + r.dvOwn, 0)),
    dvExt: r1(rows.reduce((a, r) => a + r.dvExt, 0)),
    propUsed: r3(rows.reduce((a, r) => a + r.propUsed, 0)),
    propUsedBy: rows.reduce<Record<Id, number>>((a, r) => { for (const [k, q] of Object.entries(r.propUsedBy)) a[k] = r3((a[k] ?? 0) + q); return a; }, {}),
    days: day - startDay,
  };
  return { voyage: voyage.id, mode, rows, problems, hypotheticals: [...hyps], totals };
}

/** The rulebook's two checks plus the voyage structure, combined into one verdict. */
export function checkPlan(game: Game, model: PhysicsModel, voyage: Voyage): PlanCheck {
  const structure = structureProblems(game.world, voyage);
  const hardware = walk(game, model, voyage, 'hardware');
  const stock = walk(game, model, voyage, 'stock');
  const hardwareProblems = [...structure, ...hardware.problems.map(p => p.message)];
  const fuelWarnings = stock.problems.filter(p => p.kind === 'fuel').map(p => p.message);
  const cargoNotes = stock.problems.filter(p => p.kind === 'cargo').map(p => p.message);
  const hypotheticals = [...new Set([...hardware.hypotheticals, ...stock.hypotheticals])];
  const status: PlanStatus = hardwareProblems.length ? 'blocked' : fuelWarnings.length ? 'confirm' : 'ok';
  return { voyage: voyage.id, structure, hardware, stock, hardwareProblems, fuelWarnings, cargoNotes, hypotheticals, status, activatable: status !== 'blocked' && hypotheticals.length === 0 };
}
