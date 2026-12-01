import { describe, expect, it } from 'vitest';
import { oberthThrow } from '../src/model/oberth';
import { starter } from './helpers';
import { L0Model } from '../src/model/l0';
import { checkPlan } from '../src/planner/walk';
import { structureProblems } from '../src/data/voyage';
import { oberthToCallisto } from '../src/demo';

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

describe('the lunar fall and the lunar window', () => {
  it('the calculator fits the lineups to a cycle the planner can store, within a day, and the world file holds it', () => {
    const g = starter();
    const r = oberthThrow(g, { target: 'leo-callisto_l2', windows: 6 });
    const f = r.fill!;
    expect(f.lunarWindow.period_d).toBeGreaterThan(24);
    expect(f.lunarWindow.period_d).toBeLessThan(27);
    expect(f.spreadD).toBeLessThan(1);
    expect(f.lunarWindow.half_width_d).toBeCloseTo(0.12, 2);
    // The throws come near new moon: within about 50° of the Sun.
    expect(r.opportunities.every(o => Math.abs(o.moonElongDeg) < 50)).toBe(true);
    // What --fill wrote is what the calculator finds.
    const v = g.world.edges.find(e => e.id === 'earth_lunar_fall-callisto_l2')!.variants[0];
    expect(v.lunar_window).toEqual(f.lunarWindow);
    expect(v.departure_kms).toBe(f.departureKms);
    expect(g.world.edges.find(e => e.id === 'llo-earth_lunar_fall')!.variants[0].dv_kms).toBe(f.lloKms);
  });

  it('level 0 departs only on a lineup inside the Jupiter window, and the stored lineups land near the real ones', () => {
    const g = starter();
    const m = new L0Model(g.world);
    const r = oberthThrow(g, { target: 'leo-callisto_l2', windows: 6 });
    let day = 0;
    for (let k = 0; k < 6; k++) {
      const c = m.transfer('earth_lunar_fall-callisto_l2', 'perigee', day);
      expect(c.lineup).toBeDefined();
      expect(c.lineup!.offDays).toBe(0);
      expect(c.offOptimumDays).toBeLessThanOrEqual(20);
      const near = Math.min(...r.opportunities.map(o => Math.abs(o.burnDay - c.departDay)));
      expect(near).toBeLessThan(1);
      day = c.departDay + 30;
    }
    // Arriving a few hours late costs the slope; past the half-width it waits for the next lineup.
    const c0 = m.transfer('earth_lunar_fall-callisto_l2', 'perigee', 0);
    const late = m.transfer('earth_lunar_fall-callisto_l2', 'perigee', c0.departDay + 0.1);
    expect(late.departDay).toBeCloseTo(c0.departDay + 0.1, 6);
    expect(late.departureKms).toBeGreaterThan(c0.departureKms + 0.2);
    const missed = m.transfer('earth_lunar_fall-callisto_l2', 'perigee', c0.departDay + 0.5);
    expect(missed.departDay).toBeGreaterThan(c0.departDay + 20);
  });

  it('the Oberth voyage waits at LLO, not on the fall, and burns on the lineup', () => {
    const g = starter();
    const r = checkPlan(g, new L0Model(g.world), oberthToCallisto());
    expect(r.hardwareProblems).toEqual([]);
    const rows = r.hardware.rows;
    const llo = rows.find(x => x.kind === 'stay' && x.node === 'llo')!;
    expect(llo.waitD).toBeGreaterThan(200);
    expect(llo.notes.join()).toContain('waiting to pass earth_lunar_fall');
    const dep = rows.find(x => x.kind === 'departure')!;
    expect(dep.notes.join()).toContain("on the Moon's lineup");
    expect(rows.some(x => x.kind === 'stay' && x.node === 'earth_lunar_fall')).toBe(false);
  });

  it('a stay on the fall is refused', () => {
    const g = starter();
    const v = oberthToCallisto();
    v.legs[0].phases = [{ type: 'transfer' }, { type: 'stay', node: 'earth_lunar_fall', duration_d: 1, ops: [] }];
    expect(structureProblems(g.world, v).join()).toContain('a stay at earth_lunar_fall: trains only pass through it');
  });
});
