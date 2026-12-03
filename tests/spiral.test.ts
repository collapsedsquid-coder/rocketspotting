import { describe, expect, it } from 'vitest';
import { SPIRAL_CUTOFF, spiralDuty, stretchedSpiral } from '../src/model/spiral';

describe('the stretched-orbit spiral surrogate', () => {
  it('costs a fixed multiple of the single burn, at the default cut-off', () => {
    expect(SPIRAL_CUTOFF).toBe(0.8);
    // Earth: an ellipse from LEO out to GEO height, lowered to LEO. The single burn is 2.40 km/s.
    const s = stretchedSpiral(398600.4, 6778, 42164, 'inward', 0.4e-3);
    expect(s.impulsiveKms).toBeCloseTo(2.40, 2);
    expect(s.dvKms).toBeCloseTo(2.76, 2);
    expect(s.thrustDays!).toBeCloseTo(80, 0);
    expect(s.days!).toBeGreaterThan(450); // inward spirals wait out most of each orbit far out
    expect(s.days!).toBeLessThan(600);
  });
  it('takes its duty from the table, interpolated by stretch, held at the ends', () => {
    expect(spiralDuty('inward', 1)).toBeCloseTo(0.254, 3);
    expect(spiralDuty('inward', 4)).toBeCloseTo(0.183, 3);
    expect(spiralDuty('inward', 100)).toBeCloseTo(0.048, 3);
    expect(spiralDuty('outward', 5.66)).toBeGreaterThan(0.314);
  });
});
