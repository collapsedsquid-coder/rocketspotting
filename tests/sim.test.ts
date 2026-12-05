import { describe, expect, it } from 'vitest';
import { simulateRun, addTallies } from '../src/sim/run';
import { L0Model } from '../src/model/l0';
import { couple, voyage } from '../src/demo';
import { starter } from './helpers';
import { heldAt } from '../src/data/stations';

describe('dev tool: simulate a run as if it succeeded', () => {
  const run = () => voyage({ id: 'sim', movers: ['liburna'], assumed: { day: 0, tanks: 'full' },
    setup: { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [couple('bulk_100', 'm'), { op: 'load', car: 'm', cargo: 'metals', qty: 60 }, { op: 'refuel', qty: 'fill' }] }] },
    legs: [{ edge: 'leo-luna_l2', variant: 'direct', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1, ops: [{ op: 'decouple', car: 'm' }] }] }] });
  it('applies the run to the world: what it took, what it left, the train parked; debt where the world was short', () => {
    const g0 = starter();
    const metalsL2 = (heldAt(g0, 'luna_l2', 'player') as Record<string, number>).metals ?? 0;
    const { game: g1, report } = simulateRun(g0, new L0Model(g0.world), run(), 1);
    // LEO had no metals: debt, but the run goes ahead.
    expect(report.debt.cargo.leo?.metals).toBe(60);
    expect(report.debt.cars).toEqual({}); // LEO had a spare bulk car (car_0007), and the run took it
    expect(report.log[0]).toBe('leo: take 100 t bulk car_0007');
    // The car went to the L2 station emptied, its metals in the store.
    expect((heldAt(g1, 'luna_l2', 'player') as Record<string, number>).metals).toBeCloseTo(metalsL2 + 60, 6);
    expect(g1.snapshot.cars.some(c => c.type === 'bulk_100' && c.at.mover === 'l2_station_1')).toBe(true);
    // The train parked at L2 as a new mover, with a park.
    expect(report.train.node).toBe('luna_l2');
    const m = g1.snapshot.movers.find(x => x.id === report.train.movers[0])!;
    expect(m.class).toBe('liburna');
    expect(g1.plans.parks!.some(p => p.mover === m.id)).toBe(true);
    expect(report.invalid).toEqual([]);
    // The original is untouched, and a second run starts from the first's world; the debt adds up.
    expect(g0.snapshot.movers.some(x => x.id === m.id)).toBe(false);
    const second = simulateRun(g1, new L0Model(g1.world), run(), 2);
    expect(addTallies(report.debt.cargo, second.report.debt.cargo).leo.metals).toBe(120);
    expect(second.report.train.movers[0]).not.toBe(m.id);
    expect(second.report.log[0]).toBe('leo: take 100 t bulk car_0008'); // car_0007 went with the first run
  });
});
