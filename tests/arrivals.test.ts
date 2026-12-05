import { describe, expect, it } from 'vitest';
import { arrivalOptions, missing, needsText } from '../src/planner/arrivals';
import { livePlanner, type Consist } from '../src/planner/course';
import { walkCourse } from '../src/planner/courseWalk';
import { L0Model } from '../src/model/l0';
import { starter } from './helpers';

const opt = (node: string, vinf: number, id: string) => arrivalOptions(starter().world, node, vinf).find(o => o.option === id)!;

describe('arrival options for the leg optimizer', () => {
  it('offers tours, a spiral, and a tour with a spiral at the Galilean moons', () => {
    const ids = arrivalOptions(starter().world, 'ganymede_orbit', 5.6).map(o => o.option);
    expect(ids).toEqual(['tour-365', 'tour-730', 'capture-spiral', 'tour-spiral']);
    const ts = opt('ganymede_orbit', 5.6, 'tour-spiral');
    expect(ts.needs).toEqual({ impulsive: true, traction: true });
    expect(ts.impulsiveKms + ts.tractionKms).toBeGreaterThan(4.4);
    expect(ts.impulsiveKms + ts.tractionKms).toBeLessThan(4.8);
    expect(needsText(ts)).toBe('needs an impulsive drive and a traction drive');
    // At a moon's L2 the spirals end on its orbit: no tours (they end in low orbit), no spiral down.
    const l2 = arrivalOptions(starter().world, 'callisto_l2', 5.6);
    expect(l2.map(o => o.option)).toEqual(['capture-spiral', 'tour-spiral']);
    expect(l2.every(o => o.pieces.length === 2)).toBe(true);
    expect(opt('callisto_l2', 5.6, 'capture-spiral').tractionKms).toBeLessThan(opt('callisto_orbit', 5.6, 'capture-spiral').tractionKms);
  });
  it('offers Titan aerocapture and Titan-aided capture, and Earth returns by aerocapture or the lunar fall', () => {
    expect(opt('titan_orbit', 5.4, 'titan-aero').impulsiveKms).toBeCloseTo(0.13, 2);
    expect(opt('iapetus_orbit', 5.4, 'titan-aided').impulsiveKms).toBeCloseTo(0.69, 2);
    expect(opt('iapetus_orbit', 5.4, 'titan-aided-spiral').needs.impulsive).toBe(false); // the atmosphere and a traction drive do it all
    const aero = opt('llo', 9.6, 'earth-aero-moon');
    expect(aero.impulsiveKms).toBeCloseTo(0.82, 2);
    expect(aero.needs.aeroshellKms).toBeCloseTo(14.7, 1);
    expect(opt('llo', 9.6, 'lunar-fall').impulsiveKms).toBeCloseTo(4.55, 1);
    expect(arrivalOptions(starter().world, 'mars_orbit', 3)).toEqual([]);
  });
  it('says what a consist lacks', () => {
    const g = starter();
    const heron: Consist = { mover: 'heron', cars: [] }, liburna: Consist = { mover: 'liburna', cars: [] };
    expect(missing(g.catalog, opt('callisto_orbit', 5.6, 'capture-spiral'), heron)).toEqual(['needs a traction drive']);
    expect(missing(g.catalog, opt('callisto_orbit', 5.6, 'capture-spiral'), liburna)).toEqual([]);
    expect(missing(g.catalog, opt('llo', 9.6, 'earth-aero-moon'), liburna)).toEqual(['needs an aeroshell rated for 14.7 km/s']);
    expect(missing(g.catalog, opt('llo', 9.6, 'earth-aero-moon'), { mover: 'liburna', cars: [{ type: 'aeroshell', qty: 0 }] })).toEqual(["enters at 14.7 km/s, over the aeroshell's 7.5 km/s rating"]);
    expect(missing(g.catalog, opt('llo', 9.6, 'earth-aero-moon'), { mover: 'liburna', cars: [{ type: 'earth_aeroshell', qty: 0 }] })).toEqual([]);
    expect(missing(g.catalog, opt('llo', 9.6, 'earth-aero-moon'))).toBeUndefined();
  });
});

describe('the walk flies an arrival in pieces', () => {
  const fly = (consist: Consist | undefined, course: string[], option: string) => {
    const g = starter(), m = new L0Model(g.world), plan = livePlanner(g.world, m, g.catalog, consist);
    const first = walkCourse(g, m, course, plan, consist).result;
    const vinf = 5.6, o = arrivalOptions(g.world, course[course.length - 1], vinf).find(x => x.option === option)!;
    return { before: first, after: walkCourse(g, m, course, plan, consist, undefined, 'planner-course', { [course.length - 2]: { arrival: o } }).result };
  };
  it('burns the capture on the main drive and spirals on the traction drive, the spiral taking its time', () => {
    const { after } = fly({ mover: 'liburna', cars: [] }, ['leo', 'callisto_orbit'], 'capture-spiral');
    const spirals = after.rows.filter(r => r.label.startsWith('spiral'));
    expect(spirals.length).toBe(2);
    expect(spirals.every(r => r.notes.some(n => n.startsWith('spiral on met')))).toBe(true);
    expect(spirals[0].durationD).toBeGreaterThan(30);
    expect(after.rows.find(r => r.label.startsWith('capture burn'))!.notes).toContain('on ntr');
    expect(after.problems.map(p => p.message).join()).not.toMatch(/needs a traction drive|needs an impulsive/);
  });
  it('flags a piece the train has no drive for, and an aerocapture with no shell', () => {
    expect(fly({ mover: 'heron', cars: [] }, ['leo', 'callisto_orbit'], 'capture-spiral').after.problems.map(p => p.message).join()).toMatch(/spiral to Callisto's orbit: needs a traction drive/);
    const g = starter(), m = new L0Model(g.world), c: Consist = { mover: 'galea', cars: [] }, plan = livePlanner(g.world, m, g.catalog, c);
    const o = arrivalOptions(g.world, 'llo', 9.6).find(x => x.option === 'earth-aero-moon')!;
    const r = walkCourse(g, m, ['callisto_orbit', 'llo'], plan, c, undefined, 'planner-course', { 0: { arrival: o } }).result;
    expect(r.problems.map(p => p.message).join()).toMatch(/partial aerocapture in Earth's atmosphere/);
    const rows = r.rows.filter(x => x.leg === 0).map(x => x.label);
    expect(rows).toContain('coast to the Moon');
    expect(rows).toContain('into low lunar orbit');
  });
});

describe('crossing options: sooner, for more Δv', () => {
  it('always offers leaving now, and faster crossings, by burn and by aerocapture where a shell can take it', async () => {
    const { crossingOptions } = await import('../src/planner/crossings');
    const g = starter();
    const titan = crossingOptions(g.world, g.catalog, 'leo', 'titan_orbit', 1, 136, 2350);
    expect(titan[0].name).toBe('Leave now');
    expect(titan[0].dvKms).toBeGreaterThan(20); // leaving now is terrible, and shown anyway
    const aero = titan.filter(o => o.arrival);
    expect(aero.length).toBeGreaterThan(0);
    expect(aero.every(o => o.arrivalKms < 0.2)).toBe(true); // Titan's air does the arriving
    expect(titan.filter(o => o.name.startsWith('Arrive')).every(o => o.arriveDay < 2350)).toBe(true);
  });
  it('flies a crossing on fixed dates: leaves the day asked, no wait for a window, taking its trip time', async () => {
    const { crossingOptions } = await import('../src/planner/crossings');
    const g = starter(), m = new L0Model(g.world), c: Consist = { mover: 'galea', cars: [] }, plan = livePlanner(g.world, m, g.catalog, c);
    const now = crossingOptions(g.world, g.catalog, 'leo', 'callisto_orbit', 1, 292, 1388)[0];
    const r = walkCourse(g, m, ['leo', 'callisto_orbit'], plan, c, undefined, 'planner-course', { 0: { crossing: now } }).result;
    const dep = r.rows.find(x => x.kind === 'departure')!;
    expect(dep.day).toBeLessThan(5);
    expect(dep.dvOwn).toBeCloseTo(now.departureKms, 1);
    expect(r.rows.find(x => x.kind === 'transit')!.durationD).toBe(now.tofD);
  });
});

describe('departure assists and rebalancing', () => {
  it('lists the LEO tether as a departure, and the walk lets it throw part of the departure burn', async () => {
    const { departureOptions } = await import('../src/planner/departures');
    const g = starter(), m = new L0Model(g.world), c: Consist = { mover: 'galea', cars: [] }, plan = livePlanner(g.world, m, g.catalog, c);
    const deps = departureOptions(g.world, g.catalog, 'leo');
    expect(deps.map(d => d.assist)).toEqual(['leo_tether_1']);
    expect(deps[0].dvKms).toBe(2);
    expect(departureOptions(g.world, g.catalog, 'callisto_orbit')).toEqual([]);
    const plain = walkCourse(g, m, ['leo', 'callisto_orbit'], plan, c).result.rows.find(x => x.kind === 'departure')!;
    const thrown = walkCourse(g, m, ['leo', 'callisto_orbit'], plan, c, undefined, 'planner-course', { 0: { departure: deps[0] } }).result.rows.find(x => x.kind === 'departure')!;
    expect(thrown.dvExt).toBeCloseTo(2, 3);
    expect(thrown.dvOwn).toBeCloseTo(plain.dvOwn - 2, 2);
    expect(thrown.notes.join()).toMatch(/thrown by leo_tether_1/);
  });
  it('rebalancing keeps the crossing when the throw is smaller than the departure, and moves it when the throw covers it all', async () => {
    const { rebalance } = await import('../src/planner/crossings');
    const g = starter(), ve = 900 * 9.80665e-3;
    const none = rebalance(g.world, 'leo', 'titan_orbit', 1, 136, 2350, { assistKms: 0, arrivalOption: 'titan-aero', veHigh: ve })!;
    const small = rebalance(g.world, 'leo', 'titan_orbit', 1, 136, 2350, { assistKms: 2, arrivalOption: 'titan-aero', veHigh: ve })!;
    const big = rebalance(g.world, 'leo', 'titan_orbit', 1, 136, 2350, { assistKms: 10, arrivalOption: 'titan-aero', veHigh: ve })!;
    expect([small.departDay, small.tofD]).toEqual([none.departDay, none.tofD]);
    expect(big.tofD).toBeLessThan(none.tofD);
  });
});
