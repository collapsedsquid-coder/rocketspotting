import { describe, expect, it } from 'vitest';
import { liveLeg, longBurnF } from '../src/model/live';
import { starter } from './helpers';
import { L0Model } from '../src/model/l0';
import { legCosts, livePlanner, type LegRoute } from '../src/planner/course';
import { arrivalOptions } from '../src/planner/arrivals';
import { walkCourse } from '../src/planner/courseWalk';

// Low-thrust crossings between planets: a Hohmann flown with long burns, between spirals in the wells
// (scripts/lowthrust-transfer.ts).
describe('low-thrust crossings between planets', () => {
  const isambard = (massT: number) => ({ low: true, thrustKn: 0.098, ispS: 5000, massT });
  const leg = (from: string, to: string, massT: number) => liveLeg(starter().world, from, to, 0, isambard(massT)) as Exclude<ReturnType<typeof liveLeg>, { unsupported: string }>;

  it('weights the long burns as the flown runs do', () => {
    expect(longBurnF(0.08)).toBeLessThan(0.03);
    expect(longBurnF(0.28)).toBeCloseTo(0.21, 1);
    expect(longBurnF(9.3)).toBeGreaterThan(0.99);
  });

  it('an empty Isambard to low Callisto orbit: about 32 km/s over about three years, waiting for the window', () => {
    const l = leg('leo', 'callisto_orbit', 28);
    expect(l.dvKms).toBeGreaterThan(31.5); expect(l.dvKms).toBeLessThan(33);
    expect(l.tripDays).toBeGreaterThan(1000); expect(l.tripDays).toBeLessThan(1150);
    expect(l.periodD).toBeGreaterThan(390); // the Earth–Jupiter window, every 399 days
    expect(l.departDay).toBeDefined();
  });

  it('heavier, slower: the crossing costs more and takes longer, towards the spiral', () => {
    const light = leg('leo', 'callisto_orbit', 28), heavy = leg('leo', 'callisto_orbit', 400);
    expect(heavy.dvKms).toBeGreaterThan(light.dvKms + 1);
    expect(heavy.tripDays).toBeGreaterThan(light.tripDays * 1.5);
  });

  it('a drive weak enough to spiral for more than a lap has no window to wait for', () => {
    const l = liveLeg(starter().world, 'leo', 'mars_orbit', 0, { low: true, thrustKn: 0.003, ispS: 3000, massT: 100 }) as { departDay?: number; notes: string[] };
    expect(l.departDay).toBeUndefined();
    expect(l.notes.join()).toContain('no window');
  });

  it('the walk flies it in three parts: a spiral out, the crossing, a spiral in, each with its own burn and days', () => {
    const g = starter(), m = new L0Model(g.world), c = { mover: 'isambard', cars: [{ type: 'tender_ar_20', cargo: 'argon', qty: 20 }] };
    const res = walkCourse(g, m, ['leo', 'callisto_orbit'], livePlanner(g.world, m, g.catalog, c), c).result;
    const legRows = res.rows.filter(r => r.leg === 0 && r.kind !== 'stay');
    expect(legRows.map(r => r.kind)).toEqual(['departure', 'transit', 'arrival']);
    const [out, cross, into] = legRows;
    expect(out.label).toBe('spiral out of LEO'); expect(into.label).toBe('spiral into Low Callisto orbit');
    expect(out.dvOwn).toBeCloseTo(7.67, 1); // LEO's circular speed
    expect(cross.dvOwn).toBeGreaterThan(14.4); expect(cross.dvOwn).toBeLessThan(15.5);
    expect(out.durationD).toBeGreaterThan(20); expect(into.durationD).toBeGreaterThan(20);
    expect(cross.durationD).toBeGreaterThan(1000);
    expect(legRows.every(r => r.propUsed > 0)).toBe(true);
    // For the course map: the burn leaving Earth's space and the one arriving in Jupiter's, not the whole leg.
    const lc = legCosts(res.rows, 1);
    expect(lc[0].departureKms).toBeCloseTo(out.dvOwn); expect(lc[0].arrivalKms).toBeCloseTo(into.dvOwn);
  });

  it('the Cherepanov: twice the Isambard\'s thrust on its drive, and a tank to go far on', () => {
    const g = starter(), fb = g.catalog.mover_classes.find(m => m.id === 'cherepanov')!, pe = g.catalog.mover_classes.find(m => m.id === 'isambard')!;
    expect(fb.modes[0].thrust_kn).toBeCloseTo(2 * pe.modes[0].thrust_kn!, 6);
    expect(fb.modes[0].isp_s).toBe(pe.modes[0].isp_s);
    expect(fb.max_cars).toBe(16);
  });

  it('a leg flown on a chosen drive: the Galea spiralling on its LH2 plasma mode, or capturing on its NTR and spiralling on LH2', () => {
    const g = starter(), m = new L0Model(g.world), c = { mover: 'galea', cars: [] };
    const fly = (route: LegRoute) => {
      const res = walkCourse(g, m, ['leo', 'callisto_orbit'], livePlanner(g.world, m, g.catalog, c), c, undefined, 'x', { 0: route }).result;
      const own = res.rows.filter(r => r.leg === 0 && r.kind !== 'stay');
      return { own, burnt: [...new Set(own.flatMap(r => Object.keys(r.propUsedBy).filter(k => r.propUsedBy[k] > 0)))] };
    };
    const spiral = fly({ drive: { mode: 'mpd_h2' } });
    expect(spiral.own[0].label).toBe('spiral out of LEO');
    expect(spiral.burnt).toEqual(['lh2']);
    const opt = arrivalOptions(g.world, 'callisto_orbit', 5.6).find(o => o.option === 'capture-spiral')!;
    const capture = fly({ arrival: opt, drive: { mode: 'lcntr', spiral: 'mpd_h2' } });
    expect(capture.burnt).toEqual(['lh2']); // the spirals and corrections on the LH2 plasma mode, not the argon one
    // Left to itself, the walk spirals on the first traction mode (argon) and corrects on it too.
    expect(fly({ arrival: opt }).burnt.sort()).toEqual(['argon', 'lh2']);
  });
});

describe('drives classified by their function tag', () => {
  it('one kind can be both: the Dromon\'s fusion plume is traction, its heavy mode impulsive', async () => {
    const { driveFunction, isLowThrustMode, isTractionMode } = await import('../src/data/schema');
    const { starter } = await import('./helpers');
    const d = starter().catalog.mover_classes.find(m => m.id === 'dromon')!;
    const mode = (id: string) => d.modes.find(m => m.id === id)!;
    expect(mode('plume').kind).toBe(mode('heavy').kind);
    expect(isTractionMode(mode('plume'))).toBe(true);
    expect(isLowThrustMode(mode('heavy'))).toBe(false);
    // Every mode keeps its exhaust power: about a gigawatt.
    for (const m of d.modes) expect(m.thrust_kn! * m.isp_s! * 9.80665 / 2 / 1e6).toBeCloseTo(1, 0);
    // With no function tag, the kind decides, as before.
    expect(driveFunction({ kind: 'plasma' })).toBe('traction');
    expect(driveFunction({ kind: 'sail' })).toBe('sail');
    expect(driveFunction({ kind: 'nuclear_thermal' })).toBe('impulsive');
  });
});
