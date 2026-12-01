import { describe, expect, it } from 'vitest';
import { oberthThrow } from '../src/model/oberth';
import { starter } from './helpers';

describe('mass-driver Oberth calculator', () => {
  it('to Callisto L2: about 9.0 km/s against 11.1 from LEO, found in well under a second', () => {
    const g = starter();
    const t0 = performance.now();
    const r = oberthThrow(g, { target: 'leo-callisto_l2' });
    expect(performance.now() - t0).toBeLessThan(500);
    expect(r.fall.throwKms).toBeCloseTo(2.52, 2);
    expect(r.fall.vPerigee).toBeCloseTo(10.76, 2);
    expect(r.best!.totalKms).toBeCloseTo(9.03, 1);
    expect(r.best!.fromLeo.totalKms).toBeCloseTo(11.12, 1);
    expect(r.opportunities.every(o => Math.abs(o.offOptimumD) <= 20)).toBe(true);
    // What the starter lacks for it, and the burn-length warning.
    expect(r.problems.join(' | ')).toContain('the throw needs 2.52 km/s; the mass driver gives 2.4');
    expect(r.problems.join(' | ')).toContain('no retrograde mass driver on the Moon yet');
    expect(r.problems.join(' | ')).toContain('the perigee burn takes');
  });

  it('a lower perigee buys more, and a target that is not from LEO is refused', () => {
    const g = starter();
    const low = oberthThrow(g, { target: 'leo-callisto_l2', perigeeAltKm: 200 }), high = oberthThrow(g, { target: 'leo-callisto_l2', perigeeAltKm: 2000 });
    expect(low.best!.perigeeBurnKms).toBeLessThan(high.best!.perigeeBurnKms);
    expect(oberthThrow(g, { target: 'callisto_l2-leo' }).problems.join()).toContain("isn't an interplanetary route from LEO");
  });
});
