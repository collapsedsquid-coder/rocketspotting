import { describe, expect, it } from 'vitest';
import { liveLeg } from '../src/model/live';
import { PHYS, PARKING_ALT_KM } from '../src/model/l1';
import { julianDay, longitude, planetState } from '../src/model/l2';
import { starter } from './helpers';

describe('the outer moons, Neptune, the belt and Pluto', () => {
  const w = starter().world;
  const added = ['charon', 'miranda', 'ariel', 'umbriel', 'oberon', 'puck', 'neptune', 'triton', 'proteus', 'nereid', 'ceres', 'vesta', 'pallas', 'hygiea', 'juno', 'hebe', 'lutetia', 'themis', 'pluto'];
  it('each has physical constants and an orbit node with a parking height', () => {
    for (const id of added) {
      expect(w.bodies.some(b => b.id === id), id).toBe(true);
      expect(PHYS[id], id).toBeDefined();
      expect(PARKING_ALT_KM[`${id}_orbit`], id).toBeDefined();
      expect(w.nodes.some(n => n.id === `${id}_orbit`), id).toBe(true);
    }
    expect(w.bodies.find(b => b.id === 'pluto')!.group).toBe('kuiper_belt');
    expect(w.bodies.filter(b => b.group === 'main_belt').length).toBe(9);
  });
  it('the planets and asteroids are on real orbits, their L0 phase where L2 puts them at the epoch', () => {
    const jd = julianDay(w.epoch!);
    for (const id of ['neptune', 'ceres', 'vesta', 'pallas', 'hygiea', 'juno', 'hebe', 'lutetia', 'themis', 'pluto']) {
      expect(planetState(id, jd), id).not.toBeNull();
      const ph = (w.bodies.find(b => b.id === id)!.position as { phase0_deg: number }).phase0_deg;
      expect(Math.abs(((longitude(id, jd) - ph + 540) % 360) - 180), id).toBeLessThan(0.2);
    }
  });
  it('can be reached by live legs', () => {
    for (const to of ['ceres_orbit', 'pallas_orbit', 'triton_orbit', 'oberon_orbit', 'pluto_orbit']) {
      const l = liveLeg(w, 'leo', to, 0, { low: false });
      expect('unsupported' in l, to).toBe(false);
    }
  });
});
