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

  it("a voyage can't fly the driver variant without naming the assist that throws it", () => {
    const g = starter();
    const v = voyage({ id: 'x', movers: ['kestrel'], setup: { phases: [{ type: 'stay', node: 'luna_surface', duration_d: 1 }] }, legs: [{ edge: 'luna_surface-luna_l2', variant: 'driver', phases: [{ type: 'stay', node: 'luna_l2', duration_d: 1 }] }] });
    expect(checkPlan(g, new L0Model(g.world), v).hardwareProblems.join()).toContain('the driver variant is thrown by an assist: a voyage flies it only if the leg names a launch_assist');
  });
});

describe('mass drivers only on tidally locked bodies', () => {
  it('needs a heading, and a body that always shows its planet the same face', () => {
    const g = starter();
    expect(g.world.bodies.filter(b => b.tidally_locked).map(b => b.id).sort()).toEqual(['ariel', 'callisto', 'charon', 'deimos', 'dione', 'enceladus', 'epimetheus', 'europa', 'ganymede', 'iapetus', 'io', 'janus', 'luna', 'mimas', 'miranda', 'oberon', 'phobos', 'proteus', 'puck', 'rhea', 'tethys', 'thebe', 'titan', 'titania', 'triton', 'umbriel']);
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

describe('Project Rebis: solar power satellites by mass driver', () => {
  const rebis = async () => {
    const d = await import('../src/demo');
    const g0 = starter();
    return { d, g: { ...g0, plans: { ...g0.plans, streams: d.demoStreams(), voyages: [...g0.plans.voyages, d.rebisKestrelCatch(), d.rebisIsambardToGeo()] } } };
  };
  it('one satellite in its fairing is exactly the driver\'s 20 t, thrown short of L2 in satellite mode to meet the Kestrel', async () => {
    const { d, g } = await rebis();
    const c = checkStream(g, d.lunaDriverSpsToL2());
    expect(c.hardwareProblems).toEqual([]);
    expect(c.massT).toBe(g.catalog.facility_types.find(f => f.id === 'mass_driver')!.max_t);
    expect(c.launchMode).toBe('satellite');
    expect([c.departureKms, c.arrivalKms, c.meets?.voyage]).toEqual([2.0, 0, 'rebis_kestrel_catch']);
    expect(checkStream(g, d.lunaDriverMetalsToL2()).launchMode).toBe('metals');
  });
  it('a satellite needs a fairing, comes in whole pieces, and can\'t take the metals mode', async () => {
    const { d, g } = await rebis();
    const sps = d.lunaDriverSpsToL2();
    expect(checkStream(g, { ...sps, pod: 'driver_pod_18' }).hardwareProblems.join()).toContain("can't hold solar_power_satellite");
    expect(checkStream(g, { ...sps, load: { cargo: 'solar_power_satellite', qty: 8 } }).hardwareProblems.join()).toContain('whole 16 t pieces');
    expect(checkStream(g, { ...sps, launch_mode: 'metals' }).hardwareProblems.join()).toContain('metals mode throws at 29 g, more than SPS can take (20 g)');
    expect(checkStream(g, { ...sps, edge: 'luna_surface-luna_l2', meets: undefined, launch_every_d: 10, arrival_assist: 'luna_l2_catcher_1' }).hardwareProblems.join()).toContain('gives 2 km/s in satellite mode, but the launch needs 2.4');
    expect(checkStream(g, { ...sps, launch_mode: 'gentle' }).hardwareProblems.join()).toContain('luna_driver_1 has no gentle mode (it has metals, satellite)');
  });
  it('the Kestrel catches each one at the top of its arc and brings it to L2, inside its tank', async () => {
    const { d, g } = await rebis();
    const r = checkPlan(g, new L0Model(g.world), d.rebisKestrelCatch());
    expect(r.hardwareProblems).toEqual([]);
    expect(r.status).toBe('ok');
    const up = r.hardware.rows.find(x => x.label === 'luna_throw_apex → luna_l2')!;
    expect(up.massParts.some(p => p.label === 'SPS')).toBe(true);
    const used = r.hardware.rows.reduce((a, x) => a + (x.propUsedBy.methalox ?? 0), 0);
    expect(used).toBeGreaterThan(9); expect(used).toBeLessThan(12); // taking only what the hop needs, about 10 t
  });
  it('the Isambard takes three at a time to Rebis Station One in GEO on its own argon', async () => {
    const { d, g } = await rebis();
    const r = checkPlan(g, new L0Model(g.world), d.rebisIsambardToGeo());
    expect(r.hardwareProblems).toEqual([]);
    const used = r.hardware.rows.reduce((a, x) => a + (x.propUsedBy.argon ?? 0), 0);
    expect(used).toBeLessThan(11);
    expect(r.hardware.rows.find(x => x.label === 'stay geo')!.notes.join()).toContain('deliver to rebis_station_expansion');
  });
  it('the two-body numbers behind the gentle throw: up to about 2,500 km, then about 0.72 km/s to reach L2 and stop', () => {
    const mu = 4904.87, R = 1737.4, v = 2.0, rL2 = 61350, w = 2.6617e-6;
    const a = -mu / (2 * (v * v / 2 - mu / R)), ra = 2 * a - R, va = v * R / ra;
    const at = (ra + rL2) / 2, vp = Math.sqrt(mu * (2 / ra - 1 / at)), vArr = vp * ra / rL2;
    expect(ra - R).toBeGreaterThan(2300); expect(ra - R).toBeLessThan(2700);
    const hop = (vp - va) + (w * rL2 - vArr);
    expect(hop).toBeGreaterThan(0.65); expect(hop).toBeLessThan(0.75);
    expect(g0edge('luna_throw_apex-luna_l2')).toBeCloseTo(0.72, 2);
  });
});
const g0edge = (id: string) => starter().world.edges.find(e => e.id === id)!.variants[0].dv_kms;
