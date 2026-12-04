import { describe, expect, it } from 'vitest';
import { oberthThrow } from '../src/model/oberth';
import { starter } from './helpers';
import { L0Model } from '../src/model/l0';
import { checkPlan } from '../src/planner/walk';
import { structureProblems } from '../src/data/voyage';
import { demoStreams, demoVoyages, oberthToCallisto } from '../src/demo';
import { checkStream } from '../src/planner/stream';

describe('mass-driver Oberth calculator', () => {
  it('to Callisto L2: about 9.1 km/s against 11.0 from LEO, found in well under a second', () => {
    const g = starter();
    const t0 = performance.now();
    const r = oberthThrow(g, { target: 'leo-callisto_l2' });
    expect(performance.now() - t0).toBeLessThan(500);
    expect(r.fall.throwKms).toBeCloseTo(2.52, 2);
    expect(r.fall.vPerigee).toBeCloseTo(10.76, 2);
    expect(r.best!.totalKms).toBeCloseTo(9.13, 1);
    expect(r.best!.burn.lossKms).toBeGreaterThan(0.2);
    expect(r.best!.burn.lossKms).toBeLessThan(0.4);
    expect(r.best!.fromLeo.totalKms).toBeCloseTo(11.04, 1);
    expect(r.opportunities.every(o => Math.abs(o.offOptimumD) <= 20)).toBe(true);
    // What the starter lacks for it, and the burn-length warning.
    expect(r.problems.join(' | ')).not.toContain('is hypothetical'); // the long retrograde driver is built
    expect(r.problems.join(' | ')).toContain('the perigee burn takes');
  });

  it('a lower perigee buys more, and a target that is not from LEO is refused', () => {
    const g = starter();
    const low = oberthThrow(g, { target: 'leo-callisto_l2', perigeeAltKm: 200 }), high = oberthThrow(g, { target: 'leo-callisto_l2', perigeeAltKm: 2000 });
    expect(low.best!.perigeeBurnKms).toBeLessThan(high.best!.perigeeBurnKms);
    expect(oberthThrow(g, { target: 'callisto_l2-leo' }).problems.join()).toContain("isn't an interplanetary route from LEO");
  });
});

describe('broken-plane trips', () => {
  it('with a mid-course burn, every window over 22 years costs about the same: the single arcs near 180° were the outliers', () => {
    const g = starter();
    const r = oberthThrow(g, { target: 'leo-callisto_l2', windows: 20 });
    const byWin = new Map<number, number>();
    for (const o of r.opportunities) byWin.set(o.window, Math.min(byWin.get(o.window) ?? 99, o.perigeeBurnKms + o.midcourseKms + o.arrivalKms));
    const costs = [...byWin.values()];
    expect(costs.length).toBe(20);
    expect(Math.max(...costs) - Math.min(...costs)).toBeLessThan(1.2);
    expect(r.opportunities.some(o => o.midcourseKms > 0)).toBe(true);
  });
});

describe('the perigee burn at finite thrust', () => {
  it('a Galea in boost burns shorter and loses less, but spends more propellant than in cruise', () => {
    const g = starter();
    const lib = oberthThrow(g, { target: 'leo-callisto_l2' }).best!;
    const cruise = oberthThrow(g, { target: 'leo-callisto_l2', mover: 'galea' }).best!;
    const boost = oberthThrow(g, { target: 'leo-callisto_l2', mover: 'galea', perigeeMode: 'lcntr_boost' }).best!;
    expect(boost.burn.thrustKn).toBe(385);
    expect(boost.burn.minutes).toBeLessThan(cruise.burn.minutes * 0.75);
    expect(boost.burn.lossKms).toBeLessThan(cruise.burn.lossKms * 0.6);
    expect(boost.propellant.oberthT).toBeGreaterThan(cruise.propellant.oberthT * 1.2);
    expect(cruise.propellant.oberthT).toBeLessThan(lib.propellant.oberthT * 0.65); // about 0.62 at 54 t dry (0.57 at 45 t, before the MPD)
  });

  it('a LEO departure in one burn would lose far more, which is why it is split into kicks', () => {
    const r = oberthThrow(starter(), { target: 'leo-callisto_l2' }).best!;
    expect(r.fromLeo.lossKms).toBeGreaterThan(1);
  });
});
