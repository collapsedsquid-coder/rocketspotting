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
      if (r.unsupported || r.dv_kms === undefined || v.window === null) continue; // sails: Δv from sunlight, not comparable
      if (e.from.startsWith('ryugu') || e.to.startsWith('ryugu')) continue; // too eccentric and tilted for circular orbits: level 2 checks it
      const l0 = (v.departure_kms ?? 0) + (v.arrival_kms ?? 0);
      expect(Math.abs(r.dv_kms / l0 - 1), `${e.id} ${v.id}`).toBeLessThan(0.15);
      if (r.period_d && (v.window ?? e.window)) expect(Math.abs(r.period_d - (v.window ?? e.window)!.period_d), `${e.id} window`).toBeLessThan(3);
    }
    const s = g.world.edges.find(x => x.id === 'saturn_orbit-iapetus_orbit')!;
    const est = estimate(g.world, s, s.variants[0]);
    expect(Math.abs(est.dv_kms! / s.variants[0].dv_kms! - 1)).toBeLessThan(0.02); // was stored at 2.6: far too cheap from low Saturn orbit
    expect(Math.round(est.time_d!)).toBe(s.variants[0].time_d);
  });

  it('works out float zones: a cheap entry, and a climb with losses less the air\'s spin', () => {
    const g = starter();
    const est = (id: string) => { const e = g.world.edges.find(x => x.id === id)!; return estimate(g.world, e, e.variants[0]); };
    const lift = (b: string, o: string) => est(`${b}_float_zone-${o}`).dv_kms!;
    // Jupiter dearest, then Saturn, Neptune, Uranus; Venus, from 52 km up and at 1 bar, by far the cheapest.
    expect(lift('jupiter', 'jupiter_low_orbit')).toBeGreaterThan(30);
    expect(lift('saturn', 'saturn_orbit')).toBeGreaterThan(15); expect(lift('saturn', 'saturn_orbit')).toBeLessThan(18);
    expect(lift('neptune', 'neptune_orbit')).toBeGreaterThan(lift('uranus', 'uranus_orbit'));
    expect(lift('venus', 'venus_orbit')).toBeGreaterThan(7); expect(lift('venus', 'venus_orbit')).toBeLessThan(8.5);
    expect(est('saturn_float_zone-saturn_orbit').notes.join()).toContain('drag not modelled');
    for (const b of ['venus', 'saturn', 'uranus', 'neptune']) expect(est(`${b}_orbit-${b}_float_zone`).dv_kms).toBeLessThan(0.3);
    // Every float edge's stored figure is the live one.
    for (const e of g.world.edges.filter(x => /float_zone/.test(x.id))) expect(Math.abs(estimate(g.world, e, e.variants[0]).dv_kms! - e.variants[0].dv_kms!)).toBeLessThan(0.06);
  });

  it('gives L-points a rough patched-conic stand-in', () => {
    const g = starter();
    const est = (id: string) => { const e = g.world.edges.find(x => x.id === id)!; return estimate(g.world, e, e.variants[0]); };
    // LEO to Luna L2: out to L2, co-rotating with the Moon past its orbit. A little dear against the stored 3.8.
    const l2 = est('leo-luna_l2');
    expect(l2.unsupported).toBeUndefined(); expect(l2.dv_kms).toBeGreaterThan(3.8); expect(l2.dv_kms).toBeLessThan(4.4);
    expect(l2.notes.join()).toContain('three-body');
    // LEO to L4: out to the Moon's orbit and match it, about the published 4.0.
    expect(est('leo-luna_l4').dv_kms).toBeCloseTo(3.96, 1);
    // LLO to L2: out to rest at the Hill radius, about the stored 0.8.
    expect(est('llo-luna_l2').dv_kms).toBeGreaterThan(0.6); expect(est('llo-luna_l2').dv_kms).toBeLessThan(0.85);
  });
});

describe('level 1 low thrust', () => {
  it("Edelbaum: a coplanar spiral costs the difference of circular speeds; a plane change adds to it", async () => {
    const { edelbaumDv } = await import('../src/model/l1');
    expect(edelbaumDv(7.7, 1.0)).toBeCloseTo(6.7, 6);
    expect(edelbaumDv(7.7, 7.7, 10 * Math.PI / 180)).toBeCloseTo(7.7 * Math.sqrt(2 - 2 * Math.cos((Math.PI / 2) * (10 * Math.PI / 180))), 6); // about 2.1 km/s for 10°
  });

  it('a constant-thrust burn of a small Δv takes about Δv × mass ÷ thrust', async () => {
    const { lowThrustDays } = await import('../src/model/l1');
    // 0.1 km/s on 100 t at 1 N: 1e7 s, about 115.7 days
    expect(lowThrustDays(0.1, 0.001, 3000, 100)).toBeCloseTo(115.7 * (1 - 0.1 / (2 * 29.42)), 0);
  });

  it('a sail takes longer in proportion to its mass, and the coracle sail roughly matches the loaded trip home from Psyche', async () => {
    const { sailSpiralDays } = await import('../src/model/l1');
    const t1 = sailSpiralDays(AU_KM, 2.924 * AU_KM, 1), t2 = sailSpiralDays(AU_KM, 2.924 * AU_KM, 0.5);
    expect(t2 / t1).toBeCloseTo(2, 6);
    const g = starter();
    const e = g.world.edges.find(x => x.id === 'psyche_orbit-leo')!;
    const sail = e.variants.find(v => v.id === 'sail')!;
    const r = estimate(g.world, e, sail, { sailAccel_mm_s2: 16 / 46000 * 1000 });
    expect(Math.abs(r.time_d! / sail.time_d - 1)).toBeLessThan(0.15);
  });
});
