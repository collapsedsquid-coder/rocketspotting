import { describe, expect, it } from 'vitest';
import { lambert, planetState } from '../src/model/l2';
import { PHYS } from '../src/model/l1';
import { flyby, lambertAll } from '../src/model/mga';

describe('flybys (experiment)', () => {
  it('solves Lambert as level 2 does, and finds the slow and quick one-revolution arcs too', () => {
    const a = planetState('earth', 2460000)!, b = planetState('mars', 2460250)!;
    const old = lambert(a.r, b.r, 250 * 86400)!, [nu] = lambertAll(a.r, b.r, 250 * 86400, 0);
    nu.v1.forEach((v, i) => expect(v).toBeCloseTo(old.v1[i], 6));
    expect(lambertAll(a.r, b.r, 900 * 86400, 1).map(x => x.revs)).toEqual([0, 1, 1]);
  });
  it('turns for free within reach, and charges for what it can\'t', () => {
    const mu = PHYS.venus.mu, rp = PHYS.venus.radius_km + 300;
    const turned = (deg: number): [number, number, number] => [6 * Math.cos(deg * Math.PI / 180), 6 * Math.sin(deg * Math.PI / 180), 0];
    expect(flyby([6, 0, 0], turned(20), mu, rp).dv).toBeCloseTo(0, 6);
    expect(flyby([6, 0, 0], turned(120), mu, rp).dv).toBeGreaterThan(1);
    expect(flyby([6, 0, 0], [7, 0, 0], mu, rp).dv).toBeGreaterThan(0); // a change of speed needs a burn
  });
});
