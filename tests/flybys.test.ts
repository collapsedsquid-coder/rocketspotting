import { describe, expect, it } from 'vitest';
import { starter } from './helpers';
import { L0Model } from '../src/model/l0';
import { livePlanner } from '../src/planner/course';
import { walkCourse } from '../src/planner/courseWalk';
import { bigMoons, candidates, routeCost, searchRoute } from '../src/planner/flybys';
import { validate } from '../src/data/validate';

describe('leg optimizer: flybys', () => {
  const g = starter(), m = new L0Model(g.world);
  it('tries only moon flybys at the ends, between planets (planetary flybys are switched off)', () => {
    expect(candidates(g.world, 'leo', 'llo')).toEqual([]);
    expect(candidates(g.world, 'leo', 'mars_orbit')).toEqual([[]]);
    expect(candidates(g.world, 'mars_orbit', 'venus_orbit')).toEqual([]); // no big moon at either end
  });
  it('a planetary flyby route (kept for a sandbox) is walked on its dates, flyby by flyby, and the voyage it makes validates', () => {
    const r = searchRoute(g.world, 'leo', 'mars_orbit', ['venus'], 0, 0.5)!;
    expect(r).not.toBeNull();
    const c = { mover: 'liburna', cars: [] };
    const cw = walkCourse(g, m, ['leo', 'mars_orbit'], livePlanner(g.world, m, g.catalog, c), c, { mode: 'hardware' }, 'fb', { 0: r });
    expect(cw.voyage.legs[0]).toMatchObject({ from: 'leo', to: 'mars_orbit', via: ['venus'] });
    const rows = cw.result.rows.filter(x => x.leg === 0 && x.kind !== 'stay');
    // (A pass of the Moon on the way out, if it helped, is a flyby row of its own.)
    expect(rows.filter(x => x.flyby?.body !== 'luna').map(x => x.flyby ? 'flyby' : x.kind)).toEqual(['departure', 'transit', 'flyby', 'transit', 'arrival']);
    expect(rows[0].day).toBeCloseTo(r.departDay, 0);
    expect(rows.reduce((a, x) => a + x.dvOwn, 0)).toBeCloseTo(r.dvKms, 1);
    g.plans.voyages.push(cw.voyage);
    expect(validate(g).filter(i => i.level === 'error' && i.where.includes('fb'))).toEqual([]);
  });

  it('passes moons at either end: the Moon leaving Earth, a Galilean moon arriving at Jupiter, each lowering that burn', () => {
    expect(bigMoons(g.world, 'jupiter').sort()).toEqual(['callisto', 'europa', 'ganymede', 'io']);
    expect(candidates(g.world, 'leo', 'jupiter_low_orbit')[0]).toEqual([]); // straight there, moons only
    const r = searchRoute(g.world, 'leo', 'jupiter_low_orbit', [], 0, 0.5)!;
    expect(r.moonIn).toBeDefined();
    const plain = routeCost(g.world, 'leo', 'jupiter_low_orbit', [], r.departDay, r.tofs)!;
    expect(r.arriveKms).toBeLessThan(plain.arriveKms - 0.1);
    if (r.moonOut) expect(r.departKms).toBeLessThan(plain.departKms);
    // Walked as a voyage: a flyby row for each moon, and the same burns.
    const c = { mover: 'liburna', cars: [] };
    const cw = walkCourse(g, m, ['leo', 'jupiter_low_orbit'], livePlanner(g.world, m, g.catalog, c), c, { mode: 'hardware' }, 'fbm', { 0: r });
    expect(cw.voyage.legs[0]).toMatchObject({ via: [], moon_in: r.moonIn });
    const rows = cw.result.rows.filter(x => x.leg === 0 && x.kind !== 'stay');
    expect(rows.filter(x => x.flyby).map(x => x.flyby!.body)).toEqual([...(r.moonOut ? [r.moonOut] : []), r.moonIn]);
    expect(rows.find(x => x.kind === 'arrival')!.dvOwn).toBeCloseTo(r.arriveKms, 1);
    g.plans.voyages.push(cw.voyage);
    expect(validate(g).filter(i => i.level === 'error' && i.where.includes('fbm'))).toEqual([]);
  });
});

describe('a leg over its next windows', () => {
  it('gives the median and range of 20 windows, and with moon passes each window takes the best pass', async () => {
    const { windowStats } = await import('../src/planner/windows');
    const g = starter();
    const plain = windowStats(g.world, 'leo', 'callisto_orbit', 0, 20)!, moons = windowStats(g.world, 'leo', 'callisto_orbit', 0, 20, true)!;
    expect(plain.n).toBe(20);
    expect(plain.min).toBeLessThanOrEqual(plain.median); expect(plain.median).toBeLessThanOrEqual(plain.max);
    expect(moons.median).toBeLessThan(plain.median); // a Ganymede pass on arrival, every window
    expect(windowStats(g.world, 'leo', 'llo', 0)).toBeNull(); // inside a planet's system: no windows
  });
});
