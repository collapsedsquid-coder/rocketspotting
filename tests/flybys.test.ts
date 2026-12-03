import { describe, expect, it } from 'vitest';
import { starter } from './helpers';
import { L0Model } from '../src/model/l0';
import { livePlanner } from '../src/planner/course';
import { walkCourse } from '../src/planner/courseWalk';
import { candidates, searchRoute } from '../src/planner/flybys';
import { validate } from '../src/data/validate';

describe('route optimizer: flybys', () => {
  const g = starter(), m = new L0Model(g.world);
  it('tries flybys only between planets, of planets not far beyond the ends', () => {
    expect(candidates(g.world, 'leo', 'llo')).toEqual([]);
    const c = candidates(g.world, 'leo', 'mars_orbit').map(x => x.join('-'));
    expect(c).toContain('venus');
    expect(c).not.toContain('jupiter');
  });
  it('a route found is walked on its dates, flyby by flyby, and the voyage it makes validates', () => {
    const r = searchRoute(g.world, 'leo', 'mars_orbit', ['venus'], 0, 0.5)!;
    expect(r).not.toBeNull();
    const c = { mover: 'liburna', cars: [] };
    const cw = walkCourse(g, m, ['leo', 'mars_orbit'], livePlanner(g.world, m, g.catalog, c), c, { mode: 'hardware' }, 'fb', { 0: r });
    expect(cw.voyage.legs[0]).toMatchObject({ from: 'leo', to: 'mars_orbit', via: ['venus'] });
    const rows = cw.result.rows.filter(x => x.leg === 0 && x.kind !== 'stay');
    expect(rows.map(x => x.flyby ? 'flyby' : x.kind)).toEqual(['departure', 'transit', 'flyby', 'transit', 'arrival']);
    expect(rows[0].day).toBeCloseTo(r.departDay, 0);
    expect(rows.reduce((a, x) => a + x.dvOwn, 0)).toBeCloseTo(r.dvKms, 1);
    g.plans.voyages.push(cw.voyage);
    expect(validate(g).filter(i => i.level === 'error' && i.where.includes('fb'))).toEqual([]);
  });
});
