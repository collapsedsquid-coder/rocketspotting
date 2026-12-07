import { describe, expect, it } from 'vitest';
import { starter } from './helpers';
import { L0Model } from '../src/model/l0';
import { sortMovers } from '../src/data/schema';
import { MOVER_GROUPS, legCosts, carsThatFit, consistStats, cycleEstimate, fixFuel, legPlan, livePlanner, moverGroup, storedPlanner } from '../src/planner/course';
import { walkCourse } from '../src/planner/courseWalk';

describe('leg planner sums', () => {
  const g = starter();
  const m = new L0Model(g.world);
  it('a consist\'s Δv on full tanks counts its tenders as propellant', () => {
    const c = { mover: 'liburna', cars: [{ type: 'tender_lh2_60', cargo: 'lh2', qty: 60 }, { type: 'bulk_100', cargo: 'metals', qty: 100 }] };
    const s = consistStats(g.catalog, c);
    const lib = g.catalog.mover_classes.find(x => x.id === 'liburna')!;
    expect(s.propT).toBe((lib.modes.find(x => x.primary) ?? lib.modes[0]).tank_t! + 60);
    expect(s.cargoT).toBe(100);
    expect(s.dvKms).toBeGreaterThan(0);
    expect(consistStats(g.catalog, { ...c, cars: [{ type: 'bulk_100', cargo: 'metals', qty: 150 }] }).problems.join()).toContain('overfills');
    expect(carsThatFit(g.catalog, c)).toContain('tender_lh2_60');
  });
  it('a small craft docks on a small coupler, and its load is its fuel', () => {
    const hop = g.catalog.mover_classes.find(x => x.id === 'rockhopper')!;
    const s = consistStats(g.catalog, { mover: 'kestrel', cars: [{ type: 'rockhopper', qty: 12 }] });
    expect(s.cargoT).toBeCloseTo(hop.dry_t + 12);
    expect(s.dryT).toBeCloseTo(g.catalog.mover_classes.find(x => x.id === 'kestrel')!.dry_t);
    expect(s.problems).toEqual([]);
    expect(consistStats(g.catalog, { mover: 'kestrel', cars: [{ type: 'rockhopper', qty: 20 }] }).problems.join()).toContain('overfills');
    // The Kestrel has one small coupler: a second craft doesn't fit; the Galea takes a craft and a small tender.
    expect(consistStats(g.catalog, { mover: 'kestrel', cars: [{ type: 'rockhopper', qty: 0 }, { type: 'isopod', qty: 0 }] }).problems.join()).toContain("don't fit");
    expect(consistStats(g.catalog, { mover: 'galea', cars: [{ type: 'rockhopper', qty: 12 }, { type: 'tender_mx_12', cargo: 'methalox', qty: 12 }] }).problems).toEqual([]);
    expect(carsThatFit(g.catalog, { mover: 'liburna', cars: [] })).toEqual(expect.arrayContaining(['rockhopper', 'isopod', 'tender_mx_12']));
  });
  it('the mover\'s own tanks and hold count like cars: full tanks by default, the main drive\'s propellant as fuel', () => {
    const empty = consistStats(g.catalog, { mover: 'liburna', tanks: { ntr: { cargo: 'lh2', qty: 0 } }, cars: [] });
    expect(empty.propT).toBe(0);
    expect(consistStats(g.catalog, { mover: 'liburna', cars: [] }).propT).toBe(60);
    const hop = consistStats(g.catalog, { mover: 'rockhopper', hold: { cargo: 'crew', qty: 8 }, cars: [] });
    expect(hop.cargoT).toBeCloseTo(0.8);
    expect(consistStats(g.catalog, { mover: 'rockhopper', hold: { cargo: 'crew', qty: 9 }, cars: [] }).problems.join()).toContain('overfills the hold');
    // The Galea's MPD tank holds argon: carried, not the main drive's fuel.
    const galea = consistStats(g.catalog, { mover: 'galea', cars: [] });
    expect(galea.propT).toBe(60);
    expect(galea.cargoT).toBe(5);
  });
  it('fuels up last in, first out: the mover, then its tenders, then new tenders on free couplers', () => {
    const base = { mover: 'liburna', tanks: { ntr: { cargo: 'lh2', qty: 10 } }, cars: [{ type: 'bulk_100', cargo: 'metals', qty: 100 }, { type: 'tender_lh2_60', qty: 0 }] };
    const dv = (c: Parameters<typeof consistStats>[1]) => consistStats(g.catalog, c).dvKms;
    // A little short: the mover fills first, then the existing tender just enough.
    const a = fixFuel(g.catalog, base, 4);
    expect(a.tanks!.ntr.qty).toBe(60);
    expect(a.cars.length).toBe(2);
    expect(a.cars[1].qty).toBeGreaterThan(0); expect(a.cars[1].qty).toBeLessThan(60);
    expect(dv(a)).toBeCloseTo(4, 1);
    // Far short: a new tender goes on a free coupler, the smallest that carries enough, and the bulk car stays.
    const b = fixFuel(g.catalog, base, 9);
    expect(b.cars.length).toBe(3);
    expect(b.cars[2].type).toBe('tender_lh2_225');
    expect(b.cars[0]).toEqual(base.cars[0]);
    expect(b.cars.slice(2).every(x => g.catalog.car_types.find(t => t.id === x.type)!.kind === 'tender')).toBe(true);
    expect(dv(b)).toBeCloseTo(9, 1);
    // Impossible: it fills everything it can and stops short.
    const c = fixFuel(g.catalog, base, 30);
    expect(c.cars.length).toBe(5); // the small coupler too, with a small LH2 tender
    expect(c.cars[4].type).toBe('tender_lh2_8');
    expect(dv(c)).toBeLessThan(30);
    // Spare: tenders empty first, the last one first, then the mover.
    const full = { mover: 'liburna', cars: [{ type: 'tender_lh2_60', cargo: 'lh2', qty: 60 }, { type: 'tender_lh2_60', cargo: 'lh2', qty: 60 }] };
    const d = fixFuel(g.catalog, full, 3);
    expect(d.cars[0].qty === 60 || d.cars[1].qty === 0).toBe(true); // the last tender empties first
    expect(d.tanks?.ntr === undefined || d.cars.every(x => x.qty === 0)).toBe(true); // the mover last
    expect(dv(d)).toBeCloseTo(3, 1);
    const e = fixFuel(g.catalog, full, 0.5);
    expect(e.cars.map(x => x.qty)).toEqual([0, 0]);
    expect(e.tanks!.ntr.qty).toBeLessThan(60);
    expect(dv(e)).toBeCloseTo(0.5, 1);
  });
  it('the live loop goes straight back to the start', () => {
    const live = livePlanner(g.world, m, g.catalog, undefined);
    expect(cycleEstimate(['leo', 'llo', 'callisto_l2'], 0, live, 'direct')!.loop).toEqual(['leo', 'llo', 'callisto_l2', 'leo']);
    expect(cycleEstimate(['leo', 'llo', 'callisto_l2'], 0, live)!.loop).toEqual(['leo', 'llo', 'callisto_l2', 'llo', 'leo']);
  });
  it('lists movers in the progression order, then by name', () => {
    const ids = (cat: string) => sortMovers(g.catalog, g.catalog.mover_classes.filter(x => x.category === cat)).map(x => x.id);
    expect(ids('long-haul')).toEqual(['liburna', 'galea', 'dromon']);
    expect(ids('tug')).toEqual(['kestrel', 'heron', 'osprey']);
    expect(ids('tractor')).toEqual(['isambard', 'cherepanov']);
    expect(MOVER_GROUPS.map(x => x.key).slice(0, 5)).toEqual(['long-haul', 'tug', 'tractor', 'probe', 'lander']);
  });
  it('breaks a course into phases with the walk: stays for windows, local hops, departure, transit and arrival', () => {
    const st = storedPlanner(g.world, m);
    const legRows = (rows: { kind: string; setup?: boolean }[]) => rows.filter(r => !r.setup);
    const ph = walkCourse(g, m, ['llo', 'leo', 'callisto_l2'], st, undefined).result;
    // Each stop is a stay of no time; the wait for the window falls on the stay at LEO.
    expect(legRows(ph.rows).map(p => p.kind)).toEqual(['local', 'stay', 'departure', 'transit', 'arrival', 'stay']);
    expect(ph.rows.every(r => r.propUsed === 0)).toBe(true); // no consist: no propellant
    const dep = ph.rows.find(r => r.kind === 'departure')!;
    expect(dep.day).toBe(283); // waits at LEO for the window
    // With a consist, propellant burns by the rocket equation and runs short (even in the best case).
    const c = { mover: 'liburna', cars: [{ type: 'tender_lh2_60', cargo: 'lh2', qty: 60 }, { type: 'bulk_100', cargo: 'metals', qty: 100 }] };
    const pc = walkCourse(g, m, ['llo', 'leo', 'callisto_l2'], st, c).result;
    const hop = pc.rows.find(r => !r.setup && r.kind === 'local')!;
    expect(hop.propUsed).toBeGreaterThan(0);
    expect(pc.rows.find(r => r.setup)!.massAfter).toBeCloseTo(consistStats(g.catalog, c).fullT, 1);
    expect(pc.rows.some(p => p.short)).toBe(true);
    // Live: the same shape, the live leg flown like a stored one.
    const lp = walkCourse(g, m, ['leo', 'mars_orbit'], livePlanner(g.world, m, g.catalog, undefined), undefined).result;
    expect(legRows(lp.rows).map(p => p.kind)).toEqual(['departure', 'transit', 'arrival', 'stay']);
    expect(lp.rows.find(r => r.kind === 'departure')!.notes[0]).toMatch(/^worked out live/);
    expect(lp.problems.filter(p => !p.message.startsWith('a pseudovoyage'))).toEqual([]);
    // Each leg's cost, for the course map: the whole leg, and the burns at each end where it splits.
    expect(legRows(ph.rows).filter(r => r.kind !== 'stay').map(p => p.leg)).toEqual([0, 1, 1, 1]);
    const lc = legCosts(ph.rows, 2, false);
    const rowsOf = (k: number) => ph.rows.filter(r => r.leg === k && r.kind !== 'stay');
    expect(lc[0].dvKms).toBeCloseTo(rowsOf(0)[0].dvOwn);
    expect(lc[1].dvKms).toBeCloseTo(rowsOf(1).reduce((a, r) => a + r.dvOwn + r.dvExt, 0));
    expect([lc[1].departureKms, lc[1].arrivalKms]).toEqual([rowsOf(1)[0].dvOwn + rowsOf(1)[0].dvExt, rowsOf(1)[2].dvOwn + rowsOf(1)[2].dvExt]);
    expect(lc[0].propT).toBeUndefined();
    // A live local hop keeps its two burns, for the moon's view.
    const lh = walkCourse(g, m, ['leo', 'llo'], livePlanner(g.world, m, g.catalog, c), c).result;
    const lhc = legCosts(lh.rows, 1)[0];
    expect(lhc.departureKms! + lhc.arrivalKms!).toBeCloseTo(lhc.dvKms);
    expect(lhc.departurePropT! + lhc.arrivalPropT!).toBeCloseTo(lhc.propT!, 2);
  });
  it('groups movers for the picker', () => {
    const groupOf = (id: string) => moverGroup(g.catalog.mover_classes.find(x => x.id === id)!);
    expect([groupOf('liburna'), groupOf('kestrel'), groupOf('isopod'), groupOf('coracle'), groupOf('limax'), groupOf('birch'), groupOf('chert'), groupOf('isambard')])
      .toEqual(['long-haul', 'tug', 'lander', 'sail', 'slug', 'station', 'other', 'tractor']);
  });
  it('takes the plain Hohmann way on a high-thrust main drive, the spiral on a low-thrust one', () => {
    expect(legPlan(g.world, m, 'leo', 'callisto_l2', 0).variant).toBe('hohmann');
    expect(legPlan(g.world, m, 'luna_l2', 'ryugu_orbit', 0).variant).toBe('hohmann');
    const ion = g.catalog.mover_classes.find(c => { const p = c.modes.find(x => x.primary) ?? c.modes[0]; return p && ['ion', 'plasma', 'electrothermal'].includes(p.kind); });
    if (ion) expect(legPlan(g.world, m, 'leo', 'geo', 0, ion).variant).toBe('spiral');
    expect(legPlan(g.world, m, 'leo', 'geo', 0).variant).toBe('hohmann');
  });
  it('works legs out live from the orbits, anywhere to anywhere it can, else falls back to the stored edge', () => {
    const live = livePlanner(g.world, m, g.catalog, undefined);
    const ip = live('leo', 'callisto_l2', 0);
    expect(ip.source).toBe('live');
    expect(ip.dvKms).toBeGreaterThan(10); expect(ip.dvKms).toBeLessThan(12.5); // stored: 11.25
    expect(ip.windowPeriodD).toBeCloseTo(399, -1);
    expect(ip.nextOptimum).toBeGreaterThan(200);
    // No stored edge, but the orbits give an answer.
    expect(live('llo', 'callisto_l2', 0).source).toBe('live');
    expect(live('leo', 'luna_surface', 0).dvKms).toBeGreaterThan(5);
    // Three-body and atmospheric legs fall back to the stored edge.
    expect(live('luna_l2', 'llo', 0).source).toBe('stored');
    expect(live('earth_surface', 'leo', 0)).toMatchObject({ source: 'stored', dvKms: 9.4 });
    // Low Callisto orbit has no stored routes at all, but the orbits reach it.
    const lco = live('leo', 'callisto_orbit', 0);
    expect(lco.source).toBe('live'); expect(lco.dvKms).toBeGreaterThan(8); // less than to L2: the capture burn gets Callisto's Oberth
    expect(live('callisto_orbit', 'callisto_surface', 0).source).toBe('live');
    const c = cycleEstimate(['leo', 'callisto_l2'], 0, live)!;
    expect(c.periodD).toBeGreaterThan(2000);
  });
  it('costs each leg and estimates a cycle', () => {
    const l = legPlan(g.world, m, 'leo', 'llo', 0);
    expect(l.variant).toBeDefined();
    expect(l.dvKms).toBeGreaterThan(0);
    expect(legPlan(g.world, m, 'llo', 'callisto_l2', 0).variant).toBeUndefined();
    const c = cycleEstimate(['leo', 'llo'], 0, storedPlanner(g.world, m))!;
    expect(c.closed).toBe(false);
    expect(c.loop).toEqual(['leo', 'llo', 'leo']);
    expect(c.periodD).toBeGreaterThan(0);
  });
});

describe('the leg planner, live', () => {
  const g = starter();
  const live = livePlanner(g.world, new L0Model(g.world), g.catalog, undefined);
  it('works out orbit to orbit of one body (LEO to GEO) itself, and every Luna Lagrange point from a stored edge', () => {
    const geo = live('leo', 'geo', 0);
    expect(geo.source).toBe('live');
    expect(geo.dvKms).toBeGreaterThan(3.8); expect(geo.dvKms).toBeLessThan(4.0); // the textbook 3.9 km/s
    for (const L of ['luna_l1', 'luna_l2', 'luna_l4', 'luna_l5']) {
      const l = live('leo', L, 0);
      expect([l.source, Number.isFinite(l.dvKms)]).toEqual(['stored', true]);
    }
  });
});

describe('L-points, live', () => {
  const g = starter();
  const live = livePlanner(g.world, new L0Model(g.world), g.catalog, undefined);
  it('hops between a moon and another moon\'s L-point by patched conics, with no stored edge', () => {
    const hop = live('ganymede_orbit', 'callisto_l2', 0);
    expect(hop.source).toBe('live'); expect(hop.dvKms).toBeGreaterThan(0.5); expect(hop.dvKms).toBeLessThan(4);
    expect(hop.notes?.join()).toContain('three-body');
    expect(live('callisto_orbit', 'callisto_l2', 0).source).toBe('live');
  });
  it('takes a stored edge over the stand-in inside a planet\'s system', () => {
    expect(live('leo', 'luna_l2', 0)).toMatchObject({ source: 'stored', dvKms: 3.8 });
  });
});

describe('a course as a voyage', () => {
  it('becomes a draft voyage: stored legs by edge, live legs by their ends, the consist coupled and loaded in the setup', async () => {
    const { courseToVoyage } = await import('../src/planner/course');
    const { checkPlan } = await import('../src/planner/walk');
    const { validate } = await import('../src/data/validate');
    const g = starter(), m = new L0Model(g.world);
    const live = livePlanner(g.world, m, g.catalog, undefined);
    const c = { mover: 'liburna', cars: [{ type: 'tender_lh2_60', cargo: 'lh2', qty: 60 }] };
    // LEO to LLO and back: inside a planet's system the leg planner works it live; LLO to L2 takes the stored edge.
    const v = courseToVoyage(g.catalog, g.world, ['leo', 'llo', 'luna_l2', 'llo'], live, 0, c, 'course-1');
    expect(v.movers).toEqual(['liburna']);
    expect(v.setup.phases[0]).toMatchObject({ type: 'stay', node: 'leo', ops: [{ op: 'couple', car_type: 'tender_lh2_60', as: 'c1' }, { op: 'load', car: 'c1', cargo: 'lh2', qty: 60 }, { op: 'refuel', cargo: 'lh2', target: 'tanks', qty: 'fill' }] });
    expect(v.legs[0]).toMatchObject({ from: 'leo', to: 'llo' });
    expect(v.legs[0].edge).toBeUndefined();
    expect(v.legs[1]).toMatchObject({ edge: 'llo-luna_l2' });
    g.plans.voyages.push(v);
    expect(validate(g).filter(i => i.level === 'error' && i.where.includes('course-1'))).toEqual([]);
    const pc = checkPlan(g, m, v);
    // The walk flies the live leg: LEO to LLO costs what the planner said, and nothing blocks it.
    expect(pc.hardware.rows.find(r => r.leg === 0 && r.kind === 'local')!.dvOwn).toBeCloseTo(live('leo', 'llo', 0).dvKms, 2);
    expect(pc.hardwareProblems).toEqual([]);
  });
  it('without a consist is a pseudovoyage: saved and checked without crashing, with nothing to check', async () => {
    const { courseToVoyage } = await import('../src/planner/course');
    const { checkPlan } = await import('../src/planner/walk');
    const { validate } = await import('../src/data/validate');
    const g = starter(), m = new L0Model(g.world);
    const st = storedPlanner(g.world, m);
    const v = courseToVoyage(g.catalog, g.world, ['llo', 'luna_l2', 'llo'], st, 0, undefined, 'course-2');
    expect(v.movers).toEqual([]);
    expect(v.setup.phases[0]).toMatchObject({ ops: [] });
    g.plans.voyages.push(v);
    expect(validate(g).filter(i => i.level === 'error' && i.where.includes('course-2'))).toEqual([]);
    expect(checkPlan(g, m, v).hardwareProblems.join()).toContain('pseudovoyage');
  });
  it('rejects a leg with neither an edge nor both ends, or with both', async () => {
    const { validate } = await import('../src/data/validate');
    const g = starter();
    g.plans.voyages.push({ id: 'bad', status: 'draft', movers: [], setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1 }] },
      legs: [{ from: 'leo', phases: [{ type: 'stay', node: 'llo', duration_d: 0 }] }, { edge: 'llo-luna_l2', variant: 'transfer', from: 'llo', to: 'luna_l2' }] });
    const msgs = validate(g).filter(i => i.where.includes('bad')).map(i => i.message);
    expect(msgs).toContain('a leg needs an edge, or both its ends (from and to)');
    expect(msgs).toContain('a leg names an edge or its ends, not both');
  });
});

describe('the Osprey', () => {
  it('takes one large load (a spun habitat, or a Cherepanov) with two tenders, on one high-thrust drive', async () => {
    const { slotsOf, canPlace } = await import('../src/data/couplers');
    const { craftType, isLowThrustMode } = await import('../src/data/schema');
    const { starter } = await import('./helpers');
    const cat = starter().catalog, o = cat.mover_classes.find(m => m.id === 'osprey')!;
    const habitat = cat.car_types.find(t => t.id === 'station_habitat_24')!, bird = craftType(cat, 'cherepanov')!;
    expect([habitat.coupler, bird.coupler]).toEqual(['large', 'large']);
    expect(canPlace(slotsOf(o), ['large', 'standard', 'standard', 'small'])).toBe(true);
    expect(canPlace(slotsOf(o), ['large', 'large'])).toBe(false); // two loads: two Ospreys
    expect(o.modes.every(m => !isLowThrustMode(m))).toBe(true); // no electric drive
  });
});

describe('more than one of a mover', () => {
  it('adds up their mass, tanks, thrust and couplers, and sends them all to Voyages', async () => {
    const { consistStats, carsThatFit, courseToVoyage, livePlanner } = await import('../src/planner/course');
    const { L0Model } = await import('../src/model/l0');
    const { starter } = await import('./helpers');
    const g = starter(), cat = g.catalog;
    const one = consistStats(cat, { mover: 'galea', cars: [] }), two = consistStats(cat, { mover: 'galea', count: 2, cars: [] });
    expect(two.count).toBe(2);
    expect(two.dryT).toBeCloseTo(one.dryT * 2, 6);
    expect(two.propT).toBeCloseTo(one.propT * 2, 6);
    expect(two.dvKms).toBeCloseTo(one.dvKms, 6); // twice everything: the same Δv
    expect(two.accelG).toBeCloseTo(one.accelG, 6);
    // Two Ospreys take two large loads, where one takes one.
    const hab = { type: 'station_habitat_24', qty: 0 };
    expect(consistStats(cat, { mover: 'osprey', cars: [hab, hab] }).problems.join()).toMatch(/couplers/);
    expect(consistStats(cat, { mover: 'osprey', count: 2, cars: [hab, hab] }).problems).toEqual([]);
    expect(carsThatFit(cat, { mover: 'osprey', cars: [hab] })).not.toContain('station_habitat_24');
    expect(carsThatFit(cat, { mover: 'osprey', count: 2, cars: [hab] })).toContain('station_habitat_24');
    const c = { mover: 'galea', count: 2, cars: [] }, m = new L0Model(g.world);
    const v = courseToVoyage(cat, g.world, ['leo', 'llo'], livePlanner(g.world, m, cat, c), 0, c, 'two');
    expect(v.movers).toEqual(['galea', 'galea']);
  });
});

describe('orders at the stops (the phase customizer)', () => {
  it('checks what the hardware allows, and runs as the walk does: unloads and detaches first', async () => {
    const { runOrders, consistToOrders, trainConsist, courseToVoyage, livePlanner, consistStats } = await import('../src/planner/course');
    const { stationAt } = await import('../src/data/stations');
    const { walk } = await import('../src/planner/walk');
    const { L0Model } = await import('../src/model/l0');
    const { starter } = await import('./helpers');
    const g = starter(), cat = g.catalog, has = (n: string) => stationAt(g, n);
    // Solid cargo moves with its car: the bulk car comes off the LEO station loaded with metals.
    const c = { mover: 'liburna', cars: [{ type: 'bulk_100', cargo: 'metals', qty: 60 }] };
    const course = ['leo', 'luna_l2', 'luna_l1'];
    const orders = {
      0: [...consistToOrders(cat, c), { op: 'load' as const, into: 'c1', cargo: 'metals', qty: 10 }], // solid into a car: refused, it moves with its car
      1: [
        { op: 'attach' as const, car: 'bulk_100', as: 'c2', cargo: 'ice', qty: 200 }, // more than a 100 t car holds
        { op: 'detach' as const, car: 'c1' }, // leaves with its metals; runs first, whatever the queue
        { op: 'attach' as const, car: 'bulk_100', as: 'c2', cargo: 'ice', qty: 50 }, // and an ice car in its place
      ],
      2: [{ op: 'detach' as const, car: 'c2' }], // no station at Luna L1
    };
    expect(orders[0][0]).toEqual({ op: 'attach', car: 'bulk_100', as: 'c1', cargo: 'metals', qty: 60 });
    const run = runOrders(cat, c, course, orders, has);
    expect(run.checks[0].slice(0, -1).every(x => x.ok)).toBe(true);
    expect(run.checks[0].at(-1)).toEqual({ ok: false, why: expect.stringMatching(/can't reach that car without a shunter/) });
    expect(run.checks[1][0]).toEqual({ ok: false, why: expect.stringMatching(/only holds 100/) });
    expect(run.checks[1][1].ok).toBe(true);
    expect(run.checks[1][2].ok).toBe(true);
    expect(run.after[1].cars).toEqual([{ as: 'c2', type: 'bulk_100', contents: { ice: 50 } }]);
    expect(run.checks[2][0]).toEqual({ ok: true, warn: expect.stringMatching(/no station here today/) }); // a warning: the place may have one by then
    // The train as it leaves the first stop is what the legs are priced with.
    const t = trainConsist(cat, c, run.after[0]);
    expect(t.cars).toEqual([{ type: 'bulk_100', cargo: 'metals', qty: 60 }]);
    expect(consistStats(cat, t).propT).toBeCloseTo(consistStats(cat, c).propT, 6);
    // The voyage carries the orders as its stays' ops: a loaded car is coupled and filled in one go.
    const ok = { 0: consistToOrders(cat, c), 1: [orders[1][1], orders[1][2]] };
    const v = courseToVoyage(cat, g.world, course, livePlanner(g.world, new L0Model(g.world), cat, t), 0, t, 'o', {}, ok);
    expect(v.setup!.phases[0]).toMatchObject({ ops: expect.arrayContaining([{ op: 'couple', car_type: 'bulk_100', as: 'c1', at: 'end' }, { op: 'load', car: 'c1', cargo: 'metals', qty: 60, at: 'end' }]) });
    // Each op says which half of the stay it runs in: the detach on arrival, the loaded car's attach before leaving.
    expect((v.legs[0].phases![0] as { ops?: unknown[] }).ops).toEqual([{ op: 'decouple', car: 'c1', at: 'start' }, { op: 'couple', car_type: 'bulk_100', as: 'c2', at: 'end' }, { op: 'load', car: 'c2', cargo: 'ice', qty: 50, at: 'end' }]);
    const best = walk(g, new L0Model(g.world), v, 'hardware');
    expect(best.problems.filter(p => p.kind === 'hardware')).toEqual([]);
    // A load short with today's stock is reported by its stop and op, for the order beside it.
    const today = walk(g, new L0Model(g.world), v, 'stock');
    const { ordersToOpsFrom } = await import('../src/planner/course');
    const sh = today.shorts.find(x => x.cargo === 'ice')!;
    expect(sh).toMatchObject({ stop: 1, got: 0, want: 50 });
    expect(ordersToOpsFrom(cat, t, ok[1]).from[sh.op]).toBe(1); // the ice car's attach
    const metals = today.shorts.find(x => x.cargo === 'metals')!;
    expect(metals.stop).toBe(0);
    expect(ok[0][ordersToOpsFrom(cat, t, ok[0]).from[metals.op]]).toMatchObject({ op: 'attach', cargo: 'metals' });
  });
});

describe('setup and prep, and repeating voyages', () => {
  it('attaches in the setup (once), loads in the prep, and repeating reloads at the closing stay', async () => {
    const { runOrders, consistToSetup, trainConsist, courseToVoyage, livePlanner, SETUP } = await import('../src/planner/course');
    const { stationAt } = await import('../src/data/stations');
    const { structureProblems } = await import('../src/data/voyage');
    const { walk } = await import('../src/planner/walk');
    const { L0Model } = await import('../src/model/l0');
    const { starter } = await import('./helpers');
    const g = starter(), cat = g.catalog, has = (n: string) => stationAt(g, n);
    const c = { mover: 'liburna', cars: [{ type: 'bulk_100', cargo: 'metals', qty: 60 }] };
    const dep = consistToSetup(cat, c);
    expect(dep.setup).toEqual([{ op: 'attach', car: 'bulk_100', as: 'c1', cargo: 'metals', qty: 60 }]); // it comes loaded
    expect(dep.prep.map(o => o.op)).toEqual(['load']); // the tanks
    const course = ['leo', 'luna_l2', 'leo'];
    const orders = { [SETUP]: dep.setup, 0: dep.prep, 1: [{ op: 'load' as const, into: 'tanks', cargo: 'lh2', qty: 60 }] };
    const run = runOrders(cat, c, course, orders, has, true);
    expect(run.mirror.map(x => x.ok)).toEqual([true]); // the tanks burnt: room to reload
    const t = trainConsist(cat, c, run.after[0]);
    const v = courseToVoyage(cat, g.world, course, livePlanner(g.world, new L0Model(g.world), cat, t), 0, t, 'rep', {}, orders, true);
    expect(v.repeatable).toBe(true);
    expect(v.setup.phases.map(p => (p as { ops?: { op: string }[] }).ops?.map(o => o.op))).toEqual([['couple', 'load'], ['refuel']]);
    const closing = v.legs[v.legs.length - 1].phases![0] as { node: string; ops?: { op: string }[] };
    expect(closing.node).toBe('leo');
    expect(closing.ops!.map(o => o.op)).toEqual(['refuel']); // the prep again, for the next run
    expect(structureProblems(g.world, v)).toEqual([]);
    expect(walk(g, new L0Model(g.world), v, 'hardware').problems.filter(p => p.kind === 'hardware')).toEqual([]);
  });
});

describe('orders and places', () => {
  it('what the place lacks today warns but never refuses: a car is pulled off a station, and away from one only a fluid the place holds or loose ore with a scoop can be loaded', async () => {
    const { applyOrder, emptyTrain } = await import('../src/planner/course');
    const { loadRefusal, stationAt, stockHere } = await import('../src/data/stations');
    const { starter } = await import('./helpers');
    const g = starter(), cat = g.catalog;
    const place = { station: (n: string) => stationAt(g, n), loadRefusal: (n: string, k: string, into?: import('../src/data/schema').CarType) => loadRefusal(g, n, k, stockHere(g, n, k), into) };
    const c = { mover: 'liburna', cars: [] };
    expect(stationAt(g, 'geo')).toBe(false); // the Rebis power station is an installation, not a station
    expect(applyOrder(cat, c, emptyTrain(), { op: 'attach', car: 'bulk_100', as: 'b' }, 'geo', place)).toEqual({ ok: true, warn: expect.stringMatching(/no station here today/) });
    const t = emptyTrain();
    expect(applyOrder(cat, c, t, { op: 'attach', car: 'bulk_100', as: 'b' }, 'leo', place).ok).toBe(true);
    expect(applyOrder(cat, c, t, { op: 'load', into: 'tanks', cargo: 'lh2', qty: 10 }, 'geo', place)).toEqual({ ok: true, warn: expect.stringMatching(/GEO isn't a station/) });
    expect(applyOrder(cat, c, t, { op: 'load', into: 'b', cargo: 'c_ore', qty: 10 }, 'ryugu_orbit', place)).toEqual({ ok: false, why: expect.stringMatching(/can't reach that car without a shunter/) }); // ore in a bulk car: only with the car
    // Still refused: what the train itself can't do.
    expect(applyOrder(cat, c, t, { op: 'load', into: 'b', cargo: 'lh2', qty: 10 }, 'leo', place).ok).toBe(false);
    const s = emptyTrain();
    applyOrder(cat, c, s, { op: 'attach', car: 'scoop_100', as: 's' }, 'leo', place);
    expect(applyOrder(cat, c, s, { op: 'load', into: 's', cargo: 'c_ore', qty: 10 }, 'ryugu_orbit', place).ok).toBe(true);
    // Only ore lies loose away from stations.
    expect(Object.keys(g.snapshot.stocks.psyche_orbit)).toEqual(['m_ore']);
  });
});

describe('parking', () => {
  it('starts at everything, written out, and goes to the voyage as its park', async () => {
    const { fullParking, runOrders, consistToSetup, trainConsist, courseToVoyage, livePlanner, SETUP } = await import('../src/planner/course');
    const { stationAt } = await import('../src/data/stations');
    const { validate } = await import('../src/data/validate');
    const { L0Model } = await import('../src/model/l0');
    const { starter } = await import('./helpers');
    const g = starter(), cat = g.catalog;
    const c = { mover: 'liburna', cars: [{ type: 'bulk_100', cargo: 'metals', qty: 60 }] };
    const dep = consistToSetup(cat, c);
    const course = ['leo', 'luna_l2'];
    const orders = { [SETUP]: dep.setup, 0: dep.prep };
    const run = runOrders(cat, c, course, orders, n => stationAt(g, n));
    const full = fullParking(cat, c, run.after[1]);
    expect(full.offers.cars).toEqual(['c1']);
    expect(full.offers.cargo.metals).toBe('all'); // offered by amount, all of it to start with
    expect(full.accepts.cargo).toEqual(Object.keys(full.offers.cargo));
    expect(full.accepts.cars).toContain('tender_lh2_60');
    expect(full.accepts.cars).not.toContain('station_hold_500'); // a large car: no large coupler on a Liburna
    const park = { ...full, offers: { ...full.offers, cargo: { metals: 40 } } };
    const t = trainConsist(cat, c, run.after[0]);
    const v = courseToVoyage(cat, g.world, course, livePlanner(g.world, new L0Model(g.world), cat, t), 0, t, 'pk', {}, orders, false, false, park);
    expect(v.park).toEqual(park);
    g.plans.voyages.push(v);
    expect(validate(g).filter(i => i.where.startsWith('plans.voyages[pk].park'))).toEqual([]);
    v.park!.offers.cars = ['nope'];
    expect(validate(g).filter(i => i.where.startsWith('plans.voyages[pk].park')).map(i => i.message)).toEqual(['offers car "nope", which the voyage never couples']);
  });

  it('a park takes a car left on it only if its orders accept the type', async () => {
    const { checkPlan } = await import('../src/planner/walk');
    const { L0Model } = await import('../src/model/l0');
    const { couple, voyage } = await import('../src/demo');
    const { starter } = await import('./helpers');
    const g = starter();
    const leave = voyage({ id: 'leave', movers: ['liburna'], assumed: { day: 0, tanks: 'full' },
      setup: { phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [couple('mail_10', 'm')] }] },
      legs: [{ edge: 'luna_l2-leo', variant: 'direct', phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [{ op: 'decouple', car: 'm' }] }] }] });
    const hw = () => checkPlan(g, new L0Model(g.world), leave).hardwareProblems.join();
    expect(hw()).not.toContain('accept');
    const pk = g.plans.parks!.find(p => p.mover === 'leo_station_1')!;
    pk.accepts!.cars = pk.accepts!.cars!.filter(t => t !== 'mail_10');
    expect(hw()).toContain("the station here doesn't accept a 10 t parcel car");
  });
});
