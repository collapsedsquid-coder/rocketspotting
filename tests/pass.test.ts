import { describe, expect, it } from 'vitest';
import { fallLineups, fallOf, fallPassBest, lunarFall, passPlanet, passTotal } from '../src/model/pass';
import { livePlanner, type Consist } from '../src/planner/course';
import { walkCourse } from '../src/planner/courseWalk';
import { L0Model } from '../src/model/l0';
import { starter } from './helpers';
import { validate } from '../src/data/validate';

describe('the lunar-fall pass', () => {
  it('finds the Moon lined up about once a lunar month, both ways', () => {
    const w = starter().world, f = lunarFall(w);
    expect(f.vPeri).toBeCloseTo(10.76, 1);
    expect(f.highKms).toBeCloseTo(0.82, 1);
    const out = fallLineups(w, f, 'out', 'callisto_l2', 200, 340, 1000);
    expect(out.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < out.length; i++) expect(out[i].burnDay - out[i - 1].burnDay).toBeGreaterThan(25);
    const best = out.reduce((a, b) => (passTotal(a) < passTotal(b) ? a : b));
    expect(best.perigeeKms).toBeLessThan(3.7); // the Oberth calculator's 3.1–3.6 near the optimum
    const back = fallLineups(w, f, 'in', 'callisto_orbit', 1200, 1400, 1000);
    expect(back.length).toBeGreaterThanOrEqual(5);
    expect(back.every(p => Math.abs(p.missDeg) < 1.5)).toBe(true);
  });
  const fly = (course: string[], dir: 'out' | 'in', other: string, from: number, to: number, consist: Consist = { mover: 'liburna', cars: [] }) => {
    const g = starter(), m = new L0Model(g.world), plan = livePlanner(g.world, m, g.catalog, consist);
    const f = fallOf(g.world, course[1], dir === 'out' ? course[0] : course[2])!;
    const lu = fallLineups(g.world, f, dir, other, from, to, 1000).reduce((a, b) => (passTotal(a) < passTotal(b) ? a : b));
    return { lu, r: walkCourse(g, m, course, plan, consist, undefined, 'planner-course', { 0: { pass: lu } }) };
  };
  it('flies LLO → (pass LEO) → Callisto L2: no stay at LEO, a finite perigee burn on the Moon\'s lineup', () => {
    const { lu, r } = fly(['llo', 'leo', 'callisto_l2'], 'out', 'callisto_l2', 200, 340);
    expect(r.voyage.legs[0].pass?.kind).toBe('fall');
    expect(r.voyage.legs[0].phases).toEqual([]);
    const rows = r.result.rows.filter(x => x.leg !== undefined);
    expect(rows.some(x => x.kind === 'stay' && x.label.includes('leo'))).toBe(false);
    const peri = rows.find(x => x.pass === 'leo')!;
    expect(peri.kind).toBe('departure');
    expect(peri.day).toBeCloseTo(lu.burnDay, 0);
    expect(peri.dvOwn).toBeGreaterThan(lu.perigeeKms); // the finite burn costs more
    expect(peri.dvOwn).toBeLessThan(lu.perigeeKms + 0.6);
    expect(r.result.problems.map(p => p.message).join()).not.toMatch(/lined up|pass needs|pass at .* runs/);
    // Sent to Voyages, it validates; a stay at the pass doesn't.
    const g = starter(), errs = (v: typeof r.voyage) => validate({ ...g, plans: { ...g.plans, voyages: [...(g.plans?.voyages ?? []), v] } }).filter(x => x.level === 'error' && x.where.includes('planner-course'));
    expect(errs(r.voyage)).toEqual([]);
    const stayed = { ...r.voyage, legs: [{ ...r.voyage.legs[0], phases: [{ type: 'stay' as const, node: 'leo', duration_d: 1 }] }, r.voyage.legs[1]] };
    expect(errs(stayed).map(x => x.message).join()).toMatch(/a pass has no stay/);
  });
  it('flies Callisto → (pass LEO) → LLO, and says when the Moon is off or the drive is low-thrust', () => {
    const { r } = fly(['callisto_orbit', 'leo', 'llo'], 'in', 'callisto_orbit', 1200, 1400);
    const labels = r.result.rows.filter(x => x.leg !== undefined).map(x => x.label);
    expect(labels).toContain('climb the lunar fall to the Moon');
    expect(labels).toContain('into llo');
    expect(r.result.rows.find(x => x.pass === 'leo')!.kind).toBe('arrival');
    const g = starter(), m = new L0Model(g.world), c: Consist = { mover: 'liburna', cars: [] }, plan = livePlanner(g.world, m, g.catalog, c);
    const lu = fallLineups(g.world, lunarFall(g.world), 'out', 'callisto_l2', 200, 340, 1000)[0];
    const off = walkCourse(g, m, ['llo', 'leo', 'callisto_l2'], plan, c, undefined, 'planner-course', { 0: { pass: { ...lu, burnDay: lu.burnDay + 3 } } }).result;
    expect(off.problems.map(p => p.message).join()).toMatch(/the Moon isn't lined up/);
  });

  it('passes any low orbit under a regular moon, and lines up with fast moons too', () => {
    const w = starter().world;
    expect(passPlanet(w, 'leo')).toBe('earth');
    expect(passPlanet(w, 'jupiter_low_orbit')).toBe('jupiter');
    expect(passPlanet(w, 'venus_orbit')).toBeUndefined(); // no moon
    expect(passPlanet(w, 'geo')).toBeUndefined(); // not a low orbit
    expect(passPlanet(w, 'llo')).toBeUndefined(); // around a moon
    expect(fallOf(w, 'neptune_orbit', 'triton_orbit')).toBeUndefined(); // retrograde
    expect(fallOf(w, 'leo', 'callisto_orbit')).toBeUndefined(); // not Earth's moon
    const f = fallOf(w, 'jupiter_low_orbit', 'callisto_l2')!;
    expect(f.name).toBe('the Callisto fall');
    expect(f.days).toBeGreaterThan(2.5); expect(f.days).toBeLessThan(4);
    // Leaving Callisto L2 for Earth by way of a pass low over Jupiter: lined up about every 16.7 days.
    const ls = fallLineups(w, f, 'out', 'leo', 1200, 1300, 900);
    expect(ls.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < ls.length; i++) expect(ls[i].burnDay - ls[i - 1].burnDay).toBeGreaterThan(14);
    expect(ls.every(p => Math.abs(p.missDeg) <= 1.5)).toBe(true);
    // Io goes round in under two days; the scan still follows it.
    const io = fallLineups(w, fallOf(w, 'jupiter_low_orbit', 'io_orbit')!, 'in', 'leo', 1200, 1230, 900);
    expect(io.length).toBeGreaterThanOrEqual(14);
    expect(fallPassBest(w, f, 'in', 'leo', 1250, 900)).toBeDefined();
  });
  it('flies Earth → (pass low Jupiter orbit) → Callisto L2', () => {
    const { r } = fly(['leo', 'jupiter_low_orbit', 'callisto_l2'], 'in', 'leo', 1200, 1300);
    const labels = r.result.rows.filter(x => x.leg !== undefined).map(x => x.label);
    expect(labels).toContain('climb the Callisto fall to Callisto');
    expect(r.result.rows.find(x => x.pass === 'jupiter_low_orbit')!.kind).toBe('arrival');
    expect(r.result.problems.map(p => p.message).join()).not.toMatch(/lined up|pass needs|runs between/);
  });
});
