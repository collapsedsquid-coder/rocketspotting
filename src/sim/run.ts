// A dev tool: "as if the run succeeded". Walks a voyage best case (every load and refuel gets what it
// asks for), then applies its changes to a copy of the world: cargo taken from and put into the
// stores, cars and craft taken and left, and the train parked where the run ends, as a new train
// each time. No time passes. What the world couldn't actually give (cargo, cars) is "debt"; what it
// couldn't take (no room, nowhere to leave a car) is "excess". Neither stops the run: the consist
// is assumed to have got and left what it asked.
import type { Game, Id, ParkingOrders, Voyage } from '../data/schema';
import { carTypeOf } from '../data/schema';
import { fullParkOrders, isInSpace, ownCars, parkedCars, stationAt, stationMovers } from '../data/stations';
import { unlimitedAt } from '../data/hypothetical';
import { validate } from '../data/validate';
import { fmtQty, holdsCargo, walk, type WalkResult } from '../planner/walk';
import type { PhysicsModel } from '../model/model';

/** Amounts by place, then by cargo (or car type). */
export type Tally = Record<Id, Record<Id, number>>;

export interface SimReport {
  voyage: Id;
  /** The new train: its movers' ids, where it parked, and its park's id. */
  train: { movers: Id[]; node?: Id; park?: Id };
  /** What the world couldn't give: cargo taken that wasn't there, cars taken that weren't on offer. */
  debt: { cargo: Tally; cars: Tally };
  /** What the world couldn't take: cargo with no room for it, cars with nowhere to be left. */
  excess: { cargo: Tally; cars: Tally };
  /** What moved, in words, in order. */
  log: string[];
  /** The walk's hardware problems (the run is applied anyway), and the world's validation errors after. */
  problems: string[];
  invalid: string[];
}

const add = (t: Tally, node: Id, k: Id, q: number) => { if (q > 1e-9) { (t[node] ??= {})[k] = Math.round(((t[node]?.[k] ?? 0) + q) * 1000) / 1000; } };
export const addTallies = (a: Tally, b: Tally): Tally => { const out: Tally = structuredClone(a); for (const [n, r] of Object.entries(b)) for (const [k, q] of Object.entries(r)) add(out, n, k, q); return out; };

/** Applies one best-case run of a voyage to a copy of the game, and reports what happened. */
export function simulateRun(game: Game, model: PhysicsModel, voyage: Voyage, n: number): { game: Game; report: SimReport; walked: WalkResult } {
  const walked = walk(game, model, voyage, 'hardware');
  const g: Game = structuredClone(game);
  const snap = g.snapshot, cat = g.catalog;
  const report: SimReport = { voyage: voyage.id, train: { movers: [] }, debt: { cargo: {}, cars: {} }, excess: { cargo: {}, cars: {} }, log: [], problems: walked.problems.filter(p => p.kind === 'hardware').map(p => p.message), invalid: [] };
  const who = voyage.owner ?? 'player';
  let seq = 0;
  const newId = (base: string) => { let id: string; do id = `sim${n}_${base}_${++seq}`; while (snap.cars.some(c => c.id === id) || snap.movers.some(m => m.id === id)); return id; };
  const q_ = (k: Id, q: number) => fmtQty(cat, k, q).replace(/\u00a0/g, ' ');
  const typeName = (t: Id) => carTypeOf(cat, t)?.name ?? t;
  const mine = <T extends { owner?: string }>(x: T) => (x.owner ?? 'player') === who;
  const space = (node: Id) => isInSpace(g.world, node);
  // The cars cargo is drawn from and put into at a place: its stations' own cars (their store, always
  // open to their owner), then your parked cars there, each with the mover it's on (for its park's offer).
  const storeCars = (node: Id) => {
    const out: (typeof snap.cars)[number][] = [];
    for (const m of stationMovers(g, node)) if (mine(m)) out.push(...ownCars(g, m));
    for (const m of snap.movers) if (m.at.node === node && mine(m)) out.push(...snap.cars.filter(c => c.at.mover === m.id && mine(c) && !out.includes(c)));
    return out;
  };
  const isOwn = (c: (typeof snap.cars)[number]) => stationMovers(g, String(snap.movers.find(m => m.id === c.at.mover)?.at.node ?? '')).some(m => m.id === c.at.mover && ownCars(g, m).includes(c));
  /** What a parked mover's park still offers of a cargo (Infinity for "all"), and taking some off it. */
  const offerLeft = (host: Id, k: Id): number => {
    const o = g.plans.parks?.find(p => p.mover === host)?.offers?.cargo;
    if (!o) return 0;
    if (Array.isArray(o)) return o.includes(k) ? Infinity : 0;
    const q = o[k];
    return q === 'all' ? Infinity : typeof q === 'number' ? Math.max(0, q) : 0;
  };
  const offerTaken = (host: Id, k: Id, q: number) => {
    const pk = g.plans.parks?.find(p => p.mover === host);
    const o = pk?.offers?.cargo;
    if (!pk || !o || Array.isArray(o) || typeof o[k] !== 'number') return; // "all" stays all
    o[k] = Math.max(0, Math.round(((o[k] as number) - q) * 1000) / 1000);
    report.log.push(`${host}'s park now offers ${q_(k, o[k] as number)}`);
  };
  const room = (c: (typeof snap.cars)[number], k: Id) => {
    const t = carTypeOf(cat, c.type);
    if (!t || t.kind === 'mover' || !holdsCargo(t, k, cat)) return 0;
    const crew = cat.cargo_types.find(x => x.id === k)?.class === 'crew';
    const used = Object.entries(c.contents).filter(([x]) => (cat.cargo_types.find(y => y.id === x)?.class === 'crew') === crew).reduce((a, [, q]) => a + q, 0);
    return Math.max(0, (crew ? t.capacity_persons ?? 0 : t.capacity_t ?? 0) - used);
  };
  const takeCargo = (node: Id, k: Id, q: number) => {
    if (unlimitedAt(g.world, node)) return;
    let left = q;
    for (const c of storeCars(node)) {
      // A station's own car gives what it has; a parked car only what its mover's park still offers.
      const host = String(c.at.mover ?? '');
      const x = Math.min(left, c.contents[k] ?? 0, isOwn(c) ? Infinity : offerLeft(host, k));
      if (x > 0) { c.contents[k] -= x; if (c.contents[k] < 1e-9) delete c.contents[k]; left -= x; if (!isOwn(c)) offerTaken(host, k, x); }
    }
    const st = snap.stocks[node];
    if (left > 1e-9 && st && typeof st[k] === 'number') { const x = Math.min(left, st[k] as number); st[k] = (st[k] as number) - x; left -= x; }
    else if (left > 1e-9 && st && st[k] !== undefined && typeof st[k] !== 'number') left = 0; // an unlimited stock
    add(report.debt.cargo, node, k, left);
  };
  const putCargo = (node: Id, k: Id, q: number) => {
    if (unlimitedAt(g.world, node)) return;
    let left = q;
    if (stationAt(g, node) && space(node)) {
      for (const c of storeCars(node)) { const x = Math.min(left, room(c, k)); if (x > 0) { c.contents[k] = (c.contents[k] ?? 0) + x; left -= x; } }
    } else {
      // A surface yard (or loose ore away from a station): into the place's stock.
      const st = (snap.stocks[node] ??= {});
      if (typeof st[k] === 'number' || st[k] === undefined) st[k] = ((st[k] as number | undefined) ?? 0) + left;
      left = 0;
    }
    add(report.excess.cargo, node, k, left);
  };
  const dropped: Record<string, Id> = {};

  for (const e of walked.events) {
    if (e.k === 'take') { takeCargo(e.node, e.cargo, e.q); report.log.push(`${e.node}: take ${q_(e.cargo, e.q)}`); }
    else if (e.k === 'put') { putCargo(e.node, e.cargo, e.q); report.log.push(`${e.node}: put ${q_(e.cargo, e.q)} in store`); }
    else if (e.k === 'deliver') report.log.push(`${e.node}: deliver ${q_(e.cargo, e.q)}${e.request ? ` to ${e.request}` : ''}`);
    else if (e.k === 'pump') {
      const src = snap.cars.find(c => c.id === e.source);
      const x = Math.min(e.q, src?.contents[e.cargo] ?? 0);
      if (src) { src.contents[e.cargo] = (src.contents[e.cargo] ?? 0) - x; if (src.contents[e.cargo] < 1e-9) delete src.contents[e.cargo]; }
      if (src && x > 0 && typeof src.at.mover === 'string') offerTaken(src.at.mover, e.cargo, x);
      add(report.debt.cargo, e.node, e.cargo, e.q - x);
      report.log.push(`${e.node}: pump ${q_(e.cargo, e.q)} from ${e.source}`);
    } else if (e.k === 'carOut') {
      // That car, or any car of the type parked on a station there (an empty one first): cars are interchangeable.
      let car = e.id ? snap.cars.find(c => c.id === e.id) : undefined;
      const craft = e.id ? snap.movers.find(m => m.id === e.id) : undefined;
      if (craft) { snap.movers = snap.movers.filter(m => m !== craft); report.log.push(`${e.node}: take ${craft.class} ${craft.id}`); continue; }
      if (!car) {
        const spare = stationMovers(g, e.node).flatMap(m => parkedCars(g, m)).filter(c => c.type === e.type && mine(c));
        car = spare.find(c => !Object.values(c.contents).some(q => q > 1e-9)) ?? spare[0];
      }
      if (car) { snap.cars = snap.cars.filter(c => c !== car); report.log.push(`${e.node}: take ${typeName(e.type)} ${car.id}${Object.keys(car.contents).length ? ' (with what it held)' : ''}`); }
      else { add(report.debt.cars, e.node, e.type, 1); report.log.push(`${e.node}: take ${typeName(e.type)}: none there (debt)`); }
    } else if (e.k === 'carIn') {
      const host = e.to ? dropped[e.to] : e.onto ?? stationMovers(g, e.node).find(mine)?.id;
      const onSurface = !space(e.node) && stationAt(g, e.node);
      if (!host && !onSurface) { add(report.excess.cars, e.node, e.type, 1); report.log.push(`${e.node}: leave ${typeName(e.type)}: nowhere to leave it (excess)`); continue; }
      const id = newId(e.type);
      snap.cars.push({ id, type: e.type, owner: who, at: host ? { mover: host } : { node: e.node }, contents: { ...e.contents } });
      report.log.push(`${e.node}: leave ${typeName(e.type)} ${id}${host ? ` on ${host}` : ' in the yard'}`);
    } else if (e.k === 'craftIn') {
      const id = newId(e.cls);
      snap.movers.push({ id, class: e.cls, owner: who, tanks: { ...e.tanks }, at: { node: e.node } });
      if (e.handle) dropped[e.handle] = id;
      report.log.push(`${e.node}: leave ${e.cls} ${id}`);
    }
  }

  // The train parks where the run ends: new movers, its cars on them, its tanks and holds as they are.
  const node = walked.finalNode;
  const fin = walked.final;
  const movers = voyage.movers.map(cls => ({ id: newId(cls), cls: cat.mover_classes.find(m => m.id === cls)! })).filter(m => m.cls);
  let ti = 0, hi = 0;
  for (const m of movers) {
    const tanks: Record<Id, number> = {};
    for (const md of m.cls.modes) if (md.propellant && md.tank_t) tanks[md.id] = Math.round((fin.tanks[ti++] ?? 0) * 1000) / 1000;
    const hold = m.cls.hold ? { ...(fin.holds?.[hi++] ?? {}) } : undefined;
    snap.movers.push({ id: m.id, class: m.cls.id, owner: who, tanks, at: { node }, ...(hold ? { hold } : {}) });
  }
  report.train = { movers: movers.map(m => m.id), node };
  const handles: Record<string, Id> = {};
  const used = movers.map(() => 0);
  for (const c of fin.cars) {
    const i = Math.max(0, movers.findIndex((m, j) => used[j] < m.cls.max_cars));
    used[i]++;
    const t = carTypeOf(cat, c.type);
    if (t?.kind === 'mover') {
      const id = newId(c.type);
      snap.movers.push({ id, class: c.type, owner: who, tanks: { ...(c.carried ?? {}) }, at: { docked: movers[i]?.id } });
      if (c.handle) handles[c.handle] = id;
    } else {
      const id = newId(c.type);
      snap.cars.push({ id, type: c.type, owner: who, at: { mover: movers[i]?.id }, contents: { ...c.contents } });
      if (c.handle) handles[c.handle] = id;
    }
  }
  // Its park: the voyage's parking orders (its cars by their new ids), or everything.
  if (movers.length && node) {
    const park = voyage.park as ParkingOrders | undefined;
    const full = fullParkOrders(g, movers[0].id);
    const id = `${movers[0].id}_park`;
    g.plans.parks = [...(g.plans.parks ?? []), park
      ? { id, mover: movers[0].id, offers: { cargo: park.offers.cargo, cars: park.offers.cars.map(h => handles[h]).filter(Boolean) }, accepts: { cargo: park.accepts.cargo, cars: park.accepts.cars } }
      : { id, mover: movers[0].id, offers: full.offers, accepts: full.accepts }];
    report.train.park = id;
    report.log.push(`${node}: the train parks: ${movers.map(m => m.id).join(', ')}${fin.cars.length ? `, with ${fin.cars.length} car${fin.cars.length === 1 ? '' : 's'}` : ''}`);
  }
  report.invalid = validate(g).filter(i => i.level === 'error').map(i => `${i.where}: ${i.message}`);
  return { game: g, report, walked };
}
