import { describe, expect, it } from 'vitest';
import { PHYS } from '../src/model/l1';
import { idealClimb, landingMargin, withLosses } from '../src/model/surface';
import { starter } from './helpers';

describe('climbing off an airless body', () => {
  it('matches the Apollo ascent on the Moon and puts Europa above the old 1.4 km/s', () => {
    const moon = idealClimb(PHYS.luna.mu, PHYS.luna.radius_km, 100), europa = idealClimb(PHYS.europa.mu, PHYS.europa.radius_km, 100);
    expect(moon).toBeCloseTo(1.726, 3);
    expect(withLosses(moon, 2)).toBeCloseTo(1.83, 2); // the Apollo ascent stage, T/W about 2: about 1.85
    expect(europa).toBeCloseTo(1.476, 3); // the floor: no climb is cheaper
    expect(withLosses(europa, 1.5)).toBeGreaterThan(withLosses(europa, 3)); // low thrust pays more
    expect(landingMargin(1.62)).toBeCloseTo(0.097, 3);
  });
  it('the stored surface routes are the worked-out ones (scripts/surface-routes.ts)', () => {
    const w = starter().world, dv = (e: string) => w.edges.find(x => x.id === e)!.variants[0].dv_kms;
    expect(dv('luna_surface-llo')).toBe(1.83);
    expect(dv('europa_orbit-europa_surface')).toBe(1.64);
    expect(dv('callisto_surface-callisto_l2')).toBe(2.62);
    expect(dv('callisto_l2-europa_orbit')).toBe(3.2);
  });
});
