import { describe, expect, it } from 'vitest';
import { starter } from './helpers';
import { orbitRadiusKm, PHYS } from '../src/model/l1';
import { bestTours, tourMoon } from '../src/model/tour';

describe('moon tours (experiment)', () => {
  it('finds tours to Callisto that get cheaper with more time, ending slower at Callisto than they arrived at Jupiter', () => {
    const g = starter(), muJ = PHYS.jupiter.mu;
    const moons = ['europa', 'ganymede', 'callisto'].map(id => tourMoon(id, orbitRadiusKm(g.world.bodies.find(b => b.id === id)!)!, PHYS[id].mu, PHYS[id].radius_km, muJ));
    const r = bestTours(5.5, { muP: muJ, RP: PHYS.jupiter.radius_km, moons, target: 'callisto', lowAltKm: 100, capRp: [10, 14], capRa: [120, 200],
      budgetsD: [240, 730], phase0: { europa: 0, ganymede: 1, callisto: 2 }, beam: 60, depth: 8 });
    expect(r.every(x => Number.isFinite(x.dv))).toBe(true);
    expect(r[1].dv).toBeLessThanOrEqual(r[0].dv);
    expect(r[1].path[r[1].path.length - 1]).toMatch(/^callisto \(stop/);
    expect(r[1].days).toBeLessThanOrEqual(730);
  });
});
