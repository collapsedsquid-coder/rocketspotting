import { describe, expect, it } from 'vitest';
import { beamForceN, beamRangeKm, departureSpiral, wellSpiralDays } from '../src/model/laser';
import { AU_KM, PHYS, sailSpiralDays } from '../src/model/l1';

describe('laser sails', () => {
  it('a beam pushes a mirror with 2P/c, and stays tight out to D·d/(2.44·λ)', () => {
    expect(beamForceN(1)).toBeCloseTo(6.67, 2);
    expect(beamRangeKm(1.6, 10, 1.06)).toBeCloseTo(6.19e6, -4);
  });

  it("inside Earth's well, more push means proportionally less time", () => {
    const a = wellSpiralDays(PHYS.earth.mu, 6771, Infinity, 1e-3), b = wellSpiralDays(PHYS.earth.mu, 6771, Infinity, 1e-3, 1e-3);
    expect(a / b).toBeCloseTo(2, 6);
    expect(a).toBeCloseTo(7.67e3 * Math.PI / 1e-3 / 86400, -1); // escape from LEO: 7.67 km/s at 1/π of 1 mm/s²
  });

  it('without a beam the departure is the plain sail spiral; with one, a heavy sail gets there sooner and a light one gains nothing', () => {
    const psyche = 2.92 * AU_KM;
    expect(departureSpiral(psyche, 0.35, 0, 6e6).days).toBeCloseTo(sailSpiralDays(AU_KM, psyche, 0.35), 6);
    const heavy = departureSpiral(psyche, 0.35, 1.45, 6.19e6);
    expect(heavy.days).toBeLessThan(sailSpiralDays(AU_KM, psyche, 0.35) - 300);
    expect(heavy.beamEnded).toBe('range');
    const light = departureSpiral(psyche, 2.67, 11.1, 6.19e6);
    expect(light.beamEnded).toBe('enough');
    expect(light.days).toBeGreaterThan(sailSpiralDays(AU_KM, psyche, 2.67)); // a kick and a coast is slower than spiralling
  });
});
