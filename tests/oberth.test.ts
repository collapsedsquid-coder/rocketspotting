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
    expect(r.problems.join(' | ')).toContain('the retrograde mass driver (luna_driver_retro_1) is hypothetical');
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
    expect(f.lunarWindow.half_width_d).toBeCloseTo(0.14, 2);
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

  it('the Oberth voyage waits at LLO, not on the fall, picks up its pod there, and burns on the lineup', () => {
    const g0 = starter();
    const g = { ...g0, plans: { ...g0.plans, streams: demoStreams() } };
    const r = checkPlan(g, new L0Model(g.world), oberthToCallisto());
    expect(r.hardwareProblems).toEqual([]);
    const rows = r.hardware.rows;
    const llo = rows.find(x => x.kind === 'stay' && x.node === 'llo')!;
    expect(llo.waitD).toBeGreaterThan(200);
    expect(llo.notes.join()).toContain('waiting to pass earth_lunar_fall');
    const dep = rows.find(x => x.kind === 'departure')!;
    expect(dep.notes.join()).toContain("on the Moon's lineup");
    expect(rows.some(x => x.kind === 'stay' && x.node === 'earth_lunar_fall')).toBe(false);
    const fall = rows.find(x => x.kind === 'local' && x.label.includes('earth_lunar_fall'))!;
    expect(fall.consist).toContain('driver_pod_18');
    expect(fall.notes.join()).toMatch(/picks up one 18.t driver pod from oberth_pods_to_callisto/);
    expect(r.hypotheticals.join()).toContain('luna_driver_retro_1');
    const last = rows[rows.length - 1];
    expect(last.consist).not.toContain('driver_pod_18');
    expect(last.notes.join()).toMatch(/unload 18.t metals/);
  });

  it('without its stream, or with a stream not timed to it, the pickup is refused', () => {
    const g = starter();
    expect(checkPlan(g, new L0Model(g.world), oberthToCallisto()).hardwareProblems.join()).toContain('no stream oberth_pods_to_callisto');
    const s = { ...demoStreams().find(x => x.id === 'oberth_pods_to_callisto')!, meets: 'someone_else' };
    const g2 = { ...g, plans: { ...g.plans, streams: [s] } };
    expect(checkPlan(g2, new L0Model(g.world), oberthToCallisto()).hardwareProblems.join()).toContain("isn't timed to meet this voyage");
  });

  it('a stream onto the fall must meet a voyage that picks its pods up', () => {
    const g = starter();
    const s = demoStreams().find(x => x.id === 'oberth_pods_to_callisto')!;
    const ok = checkStream(g, s, demoVoyages());
    expect(ok.hardwareProblems).toEqual([]);
    expect(ok.meets).toEqual({ voyage: 'oberth_to_callisto', podsPerPass: 1, cargoPerPass: 18 });
    expect(ok.hypotheticals).toContain('structure luna_driver_retro_1');
    const loose = checkStream(g, { ...s, meets: undefined, launch_every_d: 3 }, demoVoyages());
    expect(loose.hardwareProblems.join()).toContain('the stream must meet a voyage that picks them up');
    const many = checkStream(g, { ...s, pods_per_pass: 12 }, demoVoyages());
    expect(many.hardwareProblems.join()).toContain('pods thrown further apart ride paths too different to gather');
    const farside = checkStream(g, { ...s, launch_assist: 'luna_driver_1' }, demoVoyages());
    expect(farside.hardwareProblems.join()).toContain('points farside, but this route needs a retrograde throw');
  });

  it('a stay on the fall is refused', () => {
    const g = starter();
    const v = oberthToCallisto();
    v.legs[0].phases = [{ type: 'transfer' }, { type: 'stay', node: 'earth_lunar_fall', duration_d: 1, ops: [] }];
    expect(structureProblems(g.world, v).join()).toContain('a stay at earth_lunar_fall: trains only pass through it');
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
