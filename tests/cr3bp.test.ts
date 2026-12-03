import { describe, expect, it } from 'vitest';
import { PHYS } from '../src/model/l1';
import { cr3bp, deriv, integrate, jacobi, lagrangePoints, lyapunovFamily, stability } from '../src/model/cr3bp';

describe('CR3BP (experiment)', () => {
  const sys = cr3bp(PHYS.earth.mu, PHYS.luna.mu, 384400), { mu } = sys;
  it('finds the Earth–Moon Lagrange points where the textbooks have them', () => {
    const lp = lagrangePoints(mu);
    expect(lp.L1[0]).toBeCloseTo(0.83692, 4);
    expect(lp.L2[0]).toBeCloseTo(1.15568, 4);
    expect(lp.L3[0]).toBeCloseTo(-1.00506, 4);
    // At rest there: no acceleration in the rotating frame.
    for (const p of Object.values(lp)) { const a = deriv(mu)(0, [p[0], p[1], 0, 0]); expect(Math.hypot(a[2], a[3])).toBeLessThan(1e-9); }
  });
  it('keeps the Jacobi constant on a coast', () => {
    const y0 = [0.5, 0.2, 0.1, 0.3];
    const r = integrate(deriv(mu), y0, 0, 10);
    expect(jacobi(mu, r.y)).toBeCloseTo(jacobi(mu, y0), 8);
  });
  it('closes a Lyapunov orbit round L1, and it is unstable', () => {
    const [o] = lyapunovFamily(mu, 1, [0.01]);
    const r = integrate(deriv(mu), [o.x0, 0, 0, o.vy0], 0, o.T, { rtol: 1e-12, atol: 1e-13 });
    expect(Math.hypot(r.y[0] - o.x0, r.y[1], r.y[2], r.y[3] - o.vy0)).toBeLessThan(1e-6);
    expect(stability(mu, o).lambdaU).toBeGreaterThan(100);
  });
});
