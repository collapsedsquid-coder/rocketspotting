import { describe, expect, it } from 'vitest';
import { AU_KM, PHYS, escapeDv, estimate, hohmann, synodic, vCirc } from '../src/model/l1';
import { starter } from './helpers';

const sun = PHYS.sun.mu, earth = PHYS.earth.mu;

describe('level 1 calculator: the design doc benchmarks', () => {
  it('Earth to Mars by Hohmann: about 259 days, excess speeds about 2.9 and 2.6 km/s', () => {
    const h = hohmann(sun, AU_KM, 1.524 * AU_KM);
    expect(h.time_d).toBeGreaterThan(255);
    expect(h.time_d).toBeLessThan(262);
    expect(h.dv1).toBeCloseTo(2.9, 1);
    expect(h.dv2).toBeCloseTo(2.6, 1);
    expect(synodic(365.25, 687)).toBeCloseTo(780, -1);
  });

  it('Apollo-like lunar transfer: TLI about 3.1 km/s, LOI about 0.8-0.9', () => {
    const g = starter();
    const e = g.world.edges.find(x => x.id === 'leo-llo')!;
    const r = estimate(g.world, e, e.variants.find(v => v.id === 'direct')!);
    expect(r.departure_kms).toBeCloseTo(3.1, 1);
    expect(r.arrival_kms).toBeGreaterThan(0.75);
    expect(r.arrival_kms).toBeLessThan(0.95);
  });

  it('Earth escape from LEO: about 3.2 km/s in one burn, about 7.7 by spiral', () => {
    expect(escapeDv(earth, 6771, 0)).toBeCloseTo(3.2, 1);
    expect(vCirc(earth, 6771)).toBeCloseTo(7.7, 1);
  });
});

describe('level 1 against level 0', () => {
  it('agrees with the stored interplanetary Hohmann figures within 15% (they now come from level 2\'s real, eccentric orbits), and with Saturn orbit to Iapetus now that it is raised', () => {
    const g = starter();
    for (const e of g.world.edges.filter(x => x.kind === 'interplanetary')) for (const v of e.variants) {
      const r = estimate(g.world, e, v);
      if (r.unsupported || r.dv_kms === undefined) continue;
      const l0 = (v.departure_kms ?? 0) + (v.arrival_kms ?? 0);
      expect(Math.abs(r.dv_kms / l0 - 1), `${e.id} ${v.id}`).toBeLessThan(0.15);
      if (r.period_d && (v.window ?? e.window)) expect(Math.abs(r.period_d - (v.window ?? e.window)!.period_d), `${e.id} window`).toBeLessThan(3);
    }
    const s = g.world.edges.find(x => x.id === 'saturn_orbit-iapetus_orbit')!;
    const est = estimate(g.world, s, s.variants[0]);
    expect(Math.abs(est.dv_kms! / s.variants[0].dv_kms! - 1)).toBeLessThan(0.02); // was stored at 2.6: far too cheap from low Saturn orbit
    expect(Math.round(est.time_d!)).toBe(s.variants[0].time_d);
  });

  it('leaves three-body and atmospheric routes to the stored edges, and says why', () => {
    const g = starter();
    const why = (id: string) => { const e = g.world.edges.find(x => x.id === id)!; return estimate(g.world, e, e.variants[0]).unsupported; };
    expect(why('leo-luna_l2')).toContain('three-body');
    expect(why('saturn_aerostat-saturn_orbit')).toContain('atmospheric');
  });
});
