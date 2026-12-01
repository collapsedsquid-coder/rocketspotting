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
