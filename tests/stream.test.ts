import { describe, expect, it } from 'vitest';
import { checkStream } from '../src/planner/stream';
import { checkPlan } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { lunaDriverMetalsToL2, voyage } from '../src/demo';
import { starter } from './helpers';

describe('the Luna mass driver throwing metals to L2', () => {
  it('flies with no propellant: 18 t pods every 3 days, thrown at 2.4 km/s and caught at L2', () => {
    const g = starter();
    expect(validate(g).filter(i => i.level === 'error')).toEqual([]);
    const c = checkStream(g, lunaDriverMetalsToL2());
    expect(c.hardwareProblems).toEqual([]);
    expect(c.activatable).toBe(true); // the driver and the catcher are both real
    expect(c.massT).toBe(20);
    expect(c.perDay).toBeCloseTo(6, 6);
    expect(c.departureKms).toBe(2.4);
    expect(c.arrivalKms).toBe(0.1);
    expect(Math.round(c.podsPerYear)).toBe(122);
    expect(c.notes.join(' ')).toContain('400 t of metals today: 22 launches');
  });

  it('checks the assists: mass limit, Δv, rate, and that something catches the pod', () => {
    const g = starter();
    const heavy = { ...lunaDriverMetalsToL2(), pod: 'bulk_100', load: { cargo: 'metals', qty: 30 } };
    expect(checkStream(g, heavy).hardwareProblems.join()).toContain("over luna_driver_1's 20 t limit");
    const fast = { ...lunaDriverMetalsToL2(), launch_every_d: 0.05 };
    expect(checkStream(g, fast).hardwareProblems.join()).toContain("more than luna_driver_1's 10 uses a day");
    const uncaught = { ...lunaDriverMetalsToL2(), arrival_assist: undefined };
    expect(checkStream(g, uncaught).hardwareProblems.join()).toContain('a pod has no engine for the 0.1 km/s arrival');
    const turned = starter();
    turned.world.structures.find(x => x.id === 'luna_driver_1')!.heading = 'retrograde';
    expect(checkStream(turned, lunaDriverMetalsToL2()).hardwareProblems.join()).toContain('luna_driver_1 points retrograde, but this route needs a farside throw');
    const weak = starter();
    weak.catalog.facility_types.find(f => f.id === 'mass_driver')!.modes![0].dv_kms = 1.9;
    expect(checkStream(weak, lunaDriverMetalsToL2()).hardwareProblems.join()).toContain('luna_driver_1 gives 1.9 km/s in metals mode, but the launch needs 2.4');
  });

  it("a voyage can't fly the driver variant", () => {
    const g = starter();
    const v = voyage({ id: 'x', movers: ['kestrel'], setup: { phases: [{ type: 'stay', node: 'luna_surface', duration_d: 1 }] }, legs: [{ edge: 'luna_surface-luna_l2', variant: 'driver', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1 }] }] });
    expect(checkPlan(g, new L0Model(g.world), v).hardwareProblems.join()).toContain('the driver variant is for engineless pods');
  });
});

describe('mass drivers only on tidally locked bodies', () => {
  it('needs a heading, and a body that always shows its planet the same face', () => {
    const g = starter();
    expect(g.world.bodies.filter(b => b.tidally_locked).map(b => b.id).sort()).toEqual(['callisto', 'europa', 'iapetus', 'luna']);
    g.world.structures.push({ id: 'earth_driver_1', type: 'mass_driver', node: 'earth_surface', heading: 'prograde' });
    g.world.structures.push({ id: 'luna_driver_2', type: 'mass_driver', node: 'luna_surface' });
    const e = validate(g).filter(i => i.level === 'error').map(i => i.message).join(' | ');
    expect(e).toContain("earth isn't tidally locked, so a fixed launcher there has no steady heading");
    expect(e).toContain('a mass_driver needs a heading');
    // A stream thrown from it is blocked too.
    const s = { ...lunaDriverMetalsToL2(), launch_assist: 'earth_driver_1' };
    expect(checkStream(g, s).hardwareProblems.join()).toContain("earth_driver_1 is on Earth, which isn't tidally locked");
  });
});

describe('throws to the other Earth-Moon points', () => {
  it('L4 needs a retrograde driver and L5 a prograde one; slower throws are gentler to catch', () => {
    const g = starter();
    const l4 = g.world.edges.find(e => e.id === 'luna_surface-luna_l4')!;
    expect(l4.variants.map(v => [v.id, v.heading, v.arrival_kms, v.time_d])).toEqual([['driver', 'retrograde', 0.06, 30], ['driver_slow', 'retrograde', 0.03, 60]]);
    expect(g.world.edges.find(e => e.id === 'luna_surface-luna_l5')!.variants.every(v => v.heading === 'prograde')).toBe(true);
    // The starter's driver points farside, so it can't throw to L4.
    const toL4 = { ...lunaDriverMetalsToL2(), id: 'to_l4', edge: 'luna_surface-luna_l4', variant: 'driver_slow', arrival_assist: undefined };
    const p = checkStream(g, toL4).hardwareProblems.join(' | ');
    expect(p).toContain('luna_driver_1 points farside, but this route needs a retrograde throw');
    expect(p).toContain('a pod has no engine for the 0.03 km/s arrival'); // and nothing catches it there yet
    // With a retrograde driver and a catcher at L4, it flies.
    g.world.structures.push({ id: 'luna_driver_retro', type: 'mass_driver', node: 'luna_surface', heading: 'retrograde' });
    g.world.structures.push({ id: 'luna_l4_catcher', type: 'mass_catcher', node: 'luna_l4' });
    const ok = checkStream(g, { ...toL4, launch_assist: 'luna_driver_retro', arrival_assist: 'luna_l4_catcher' });
    expect(ok.hardwareProblems).toEqual([]);
    expect(ok.timeD).toBe(60);
  });
});

describe('Operation Rebis: solar power satellites by mass driver', () => {
  it('one satellite in its fairing is exactly the driver\'s 20 t, and the stream flies', async () => {
    const { lunaDriverSpsToL2 } = await import('../src/demo');
    const g = starter();
    const c = checkStream(g, lunaDriverSpsToL2());
    expect(c.hardwareProblems).toEqual([]);
    expect(c.massT).toBe(20);
    const driver = g.catalog.facility_types.find(f => f.id === 'mass_driver')!;
    expect(c.massT).toBe(driver.max_t);
    expect(c.notes.join()).toContain('2 satellite fairings at luna_surface');
  });
  it('a satellite needs a fairing, and comes in whole pieces', async () => {
    const { lunaDriverSpsToL2 } = await import('../src/demo');
    const g = starter();
    expect(checkStream(g, { ...lunaDriverSpsToL2(), pod: 'driver_pod_18' }).hardwareProblems.join()).toContain("can't hold solar_power_satellite");
    expect(checkStream(g, { ...lunaDriverSpsToL2(), load: { cargo: 'solar_power_satellite', qty: 8 } }).hardwareProblems.join()).toContain('whole 16 t pieces');
  });
  it('satellites go up in the driver\'s gentle mode, short of L2, and the L2 catcher tug brings them in', async () => {
    const { lunaDriverSpsToL2, lunaDriverMetalsToL2 } = await import('../src/demo');
    const g = starter();
    const c = checkStream(g, lunaDriverSpsToL2());
    expect(c.launchMode).toBe('satellite');
    expect([c.departureKms, c.arrivalKms]).toEqual([2.0, 0.75]);
    expect(checkStream(g, lunaDriverMetalsToL2()).launchMode).toBe('metals');
    // Full power would crush them; the gentle throw on the metals route falls short; the pod catcher can't do the tug's work.
    expect(checkStream(g, { ...lunaDriverSpsToL2(), launch_mode: 'metals' }).hardwareProblems.join()).toContain("metals mode throws at 29 g, more than SPS can take (20 g)");
    expect(checkStream(g, { ...lunaDriverSpsToL2(), variant: 'driver' }).hardwareProblems.join()).toContain('gives 2 km/s in satellite mode, but the launch needs 2.4');
    expect(checkStream(g, { ...lunaDriverSpsToL2(), arrival_assist: 'luna_l2_catcher_1' }).hardwareProblems.join()).toContain('luna_l2_catcher_1 gives 0.2 km/s, but the arrival needs 0.75');
    expect(checkStream(g, { ...lunaDriverSpsToL2(), launch_mode: 'gentle' }).hardwareProblems.join()).toContain('luna_driver_1 has no gentle mode (it has metals, satellite)');
  });
  it('the two-body numbers behind the gentle throw: up to about 2,500 km, then about 0.72 km/s of tug to reach L2 and stop', () => {
    const mu = 4904.87, R = 1737.4, v = 2.0, rL2 = 61350, w = 2.6617e-6;
    const a = -mu / (2 * (v * v / 2 - mu / R)), ra = 2 * a - R, va = v * R / ra;
    const at = (ra + rL2) / 2, vp = Math.sqrt(mu * (2 / ra - 1 / at)), vArr = vp * ra / rL2;
    expect(ra - R).toBeGreaterThan(2300); expect(ra - R).toBeLessThan(2700);
    const tug = (vp - va) + (w * rL2 - vArr);
    expect(tug).toBeGreaterThan(0.65); expect(tug).toBeLessThan(0.75);
  });
});
