import { describe, expect, it } from 'vitest';
import { lambertRevs } from '../src/model/l2';
import { liveLeg, phased } from '../src/model/live';
import { phasingOptions } from '../src/planner/crossings';
import { starter } from './helpers';

const MU = 1.32712440018e11, AU = 1.495978707e8;
/** Two-body propagation, RK4: where a start position and velocity are after dt seconds. */
function propagate(r: number[], v: number[], dt: number) {
  let x = [...r, ...v];
  const f = (s: number[]) => { const k = Math.hypot(s[0], s[1], s[2]) ** 3; return [s[3], s[4], s[5], -MU * s[0] / k, -MU * s[1] / k, -MU * s[2] / k]; };
  const n = 20000, h = dt / n;
  for (let i = 0; i < n; i++) {
    const k1 = f(x), k2 = f(x.map((a, j) => a + h / 2 * k1[j])), k3 = f(x.map((a, j) => a + h / 2 * k2[j])), k4 = f(x.map((a, j) => a + h * k3[j]));
    x = x.map((a, j) => a + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
  }
  return x.slice(0, 3);
}

describe('phasing loops', () => {
  it('the multi-revolution Lambert gives both loops, and each reaches the target', () => {
    const r1: [number, number, number] = [2.77 * AU, 0, 0], r2: [number, number, number] = [2.9 * AU * Math.cos(2), 2.9 * AU * Math.sin(2), 0.1 * AU];
    for (const [n, days] of [[1, 2400], [2, 4000]] as const) {
      const sols = lambertRevs(r1, r2, days * 86400, n);
      expect(sols.length).toBe(2); // the long- and short-period loop
      for (const s of sols) {
        const end = propagate(r1, s.v1, days * 86400);
        expect(Math.hypot(end[0] - r2[0], end[1] - r2[1], end[2] - r2[2])).toBeLessThan(5000); // km, after years
      }
    }
    expect(lambertRevs(r1, r2, 300 * 86400, 1)).toEqual([]); // too short to loop once
  });

  it('Ceres to Psyche: a loop round the Sun instead of a 55-year wait, for about the same Δv', () => {
    const w = starter().world, ready = 2800;
    const l = liveLeg(w, 'ceres_orbit', 'psyche_orbit', ready, { low: false });
    if ('unsupported' in l) throw new Error(l.unsupported);
    expect(l.departDay! - ready).toBeLessThan(365); // no 55-year wait: within 15% of the window, the earliest arrival
    const p = phased(w, 'ceres_orbit', 'psyche_orbit', ready, 1)!;
    expect(p.dv).toBeLessThan(4.5);
    expect(p.departDay + p.tofD - ready).toBeLessThan(10 * 365);
    // Offered as Faster options against a leg that waits for its window.
    const opts = phasingOptions(w, 'ceres_orbit', 'psyche_orbit', ready, 22860, 24260);
    expect(opts.map(o => o.revs)).toEqual([1, 2, 3, 4]);
    expect(Math.min(...opts.map(o => o.dvKms))).toBeLessThan(4);
    // Not for planets: their windows come every year or two.
    expect(phasingOptions(w, 'leo', 'callisto_orbit', 0, 400, 2500)).toEqual([]);
  });
});

describe('phasing by default', () => {
  it('a leg with a window decades off loops the Sun where that is the earliest way within 15%', () => {
    const w = starter().world;
    const l = liveLeg(w, 'ceres_orbit', 'psyche_orbit', 3773, { low: false });
    if ('unsupported' in l) throw new Error(l.unsupported);
    expect(l.revs).toBe(1);
    expect(l.method).toMatch(/phasing: 1 loop/);
  });
});
