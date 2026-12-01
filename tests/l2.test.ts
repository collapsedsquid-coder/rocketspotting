import { describe, expect, it } from 'vitest';
import { julianDay, lambert, longitude, planetState } from '../src/model/l2';
import { PHYS } from '../src/model/l1';

const angle = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('level 2 ephemeris: oppositions and conjunctions land on the right dates', () => {
  // At opposition the planet and Earth share a heliocentric longitude (to within a degree or so,
  // since oppositions are defined in geocentric longitude and orbits are tilted).
  it.each([
    ['mars', '2018-07-27'], ['mars', '2020-10-13'], ['jupiter', '2023-11-03'], ['saturn', '2023-08-27'], ['psyche', '2025-12-07'], ['psyche', '2029-08-06'],
  ])('%s at opposition on %s', (id, date) => {
    const jd = julianDay(date);
    expect(angle(longitude(id, jd), longitude('earth', jd))).toBeLessThan(2);
  });
  it('Venus at inferior conjunction on 2023-08-13', () => {
    const jd = julianDay('2023-08-13');
    expect(angle(longitude('venus', jd), longitude('earth', jd))).toBeLessThan(2);
  });
  it('the epoch: J2000 is JD 2451545.0 at noon, so 2000-01-01 starts half a day before', () => {
    expect(julianDay('2000-01-01')).toBe(2451544.5);
    expect(julianDay('2087-03-01')).toBe(2483380.5); // 31,836 days later
  });
});

describe('Lambert solver', () => {
  it("between two points on Earth's own orbit, gives back Earth's velocity", () => {
    const a = planetState('earth', 2460000.5)!, b = planetState('earth', 2460000.5 + 100)!;
    const l = lambert(a.r, b.r, 100 * 86400, PHYS.sun.mu)!;
    const d = Math.hypot(l.v1[0] - a.v[0], l.v1[1] - a.v[1], l.v1[2] - a.v[2]);
    expect(d).toBeLessThan(0.05); // km/s, against about 30
  });

  it('Mars 2020: the best C3 for a summer departure and a 200-odd day flight is about 13-16 km²/s²', () => {
    let best = Infinity;
    for (let d = julianDay('2020-07-01'); d <= julianDay('2020-08-31'); d += 2) {
      for (let tof = 180; tof <= 260; tof += 5) {
        const e = planetState('earth', d)!, m = planetState('mars', d + tof)!;
        const l = lambert(e.r, m.r, tof * 86400, PHYS.sun.mu);
        if (!l) continue;
        const vinf = Math.hypot(l.v1[0] - e.v[0], l.v1[1] - e.v[1], l.v1[2] - e.v[2]);
        best = Math.min(best, vinf * vinf);
      }
    }
    expect(best).toBeGreaterThan(12);
    expect(best).toBeLessThan(17);
  });
});

describe('level 2 window search', () => {
  it('finds LEO to Venus windows a synodic period apart, at about the stored cost', async () => {
    const { searchWindows } = await import('../src/model/l2');
    const { starter } = await import('./helpers');
    const g = starter();
    const e = g.world.edges.find(x => x.id === 'leo-venus_orbit')!;
    const r = searchWindows(g.world, e, e.variants[0], 1800);
    expect(r.windows.length).toBeGreaterThanOrEqual(3);
    const gaps = r.windows.slice(1).map((x, k) => x.optimum.departDay - r.windows[k].optimum.departDay);
    for (const gap of gaps) expect(Math.abs(gap - 584)).toBeLessThan(60); // Venus's eccentricity moves them a little
    const best = Math.min(...r.windows.map(x => x.optimum.cost));
    expect(Math.abs(best / 6.8 - 1)).toBeLessThan(0.05);
  });
});

describe('broken-plane transfer', () => {
  it('reaches a target just out of plane near 180° far cheaper than a single arc', async () => {
    const { brokenPlane, lambert } = await import('../src/model/l2');
    const mu = 1.32712440018e11, AU = 1.495978707e8;
    const r1: [number, number, number] = [AU, 0, 0];
    const v1p: [number, number, number] = [0, Math.sqrt(mu / AU), 0];
    const a = 5.2 * AU, ang = 179 * Math.PI / 180, inc = 1.3 * Math.PI / 180;
    const r2: [number, number, number] = [a * Math.cos(ang) * Math.cos(inc), a * Math.sin(ang) * Math.cos(inc), a * Math.sin(inc)];
    const dt = Math.PI * Math.sqrt(((AU + a) / 2) ** 3 / mu);
    const n: [number, number, number] = [0, 0, 1];
    const single = lambert(r1, r2, dt, mu)!, broken = brokenPlane(r1, r2, dt, n, mu)!;
    const vinf = (v: number[]) => Math.hypot(v[0] - v1p[0], v[1] - v1p[1], v[2] - v1p[2]);
    expect(vinf(broken.v1) + broken.midKms).toBeLessThan(vinf(single.v1) - 1);
    expect(broken.midKms).toBeGreaterThan(0);
    expect(broken.midKms).toBeLessThan(0.5);
    expect(Math.abs(broken.v1[2])).toBeLessThan(1e-6); // flown in the departure plane
  });
});

describe('Ryugu at level 2', () => {
  it('finds transfers from the Luna L2 station near the stored ones', async () => {
    const { searchWindows } = await import('../src/model/l2');
    const { starter } = await import('./helpers');
    const g = starter();
    const e = g.world.edges.find(x => x.id === 'luna_l2-ryugu_orbit')!;
    const r = searchWindows(g.world, e, e.variants[0], 1600);
    const best = r.windows.reduce((a, b) => (a.optimum.cost < b.optimum.cost ? a : b));
    expect(Math.abs(best.optimum.departDay - e.window!.first_optimum_d)).toBeLessThan(30);
    expect(Math.abs(best.optimum.cost / (e.variants[0].departure_kms! + e.variants[0].arrival_kms!) - 1)).toBeLessThan(0.1);
  });
});
