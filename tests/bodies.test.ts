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

describe('surfaces and close approaches', () => {
  const w = starter().world;
  const close = ['phobos', 'deimos', 'thebe', 'epimetheus', 'janus', 'mimas', 'puck', 'proteus', 'ryugu'];
  it('every airless moon, dwarf planet and asteroid has a surface to land on, or a close approach instead', () => {
    for (const b of w.bodies.filter(x => (x.kind === 'moon' || x.kind === 'asteroid' || x.id === 'mercury') && !x.atmosphere)) {
      const ns = w.nodes.filter(n => n.body === b.id);
      if (close.includes(b.id)) {
        expect(ns.some(n => n.close_approach), b.id).toBe(true);
        expect(ns.some(n => n.kind === 'surface'), b.id).toBe(false);
      } else {
        expect(ns.some(n => n.kind === 'surface'), b.id).toBe(true);
        expect(b.surface_g_ms2, b.id).toBeGreaterThan(0);
      }
    }
  });
  it('lands and climbs live, with the losses and a hover', () => {
    const down = liveLeg(w, 'llo', 'luna_surface', 0, { low: false }), up = liveLeg(w, 'luna_surface', 'llo', 0, { low: false });
    if ('unsupported' in down || 'unsupported' in up) throw new Error('unsupported');
    expect(up.dvKms).toBeCloseTo(1.83, 2); // as stored (scripts/surface-routes.ts)
    expect(down.dvKms).toBeCloseTo(1.92, 2);
    const merc = liveLeg(w, 'mercury_surface', 'mercury_orbit', 0, { low: false });
    if ('unsupported' in merc) throw new Error('unsupported');
    expect(merc.dvKms).toBeGreaterThan(3.2);
  });
});

describe('legs to and from a planet\'s capture ellipse', () => {
  it('Europa orbit to the low-perijove ellipse: out to its high point and lower the low point there', () => {
    const w = starter().world;
    const l = liveLeg(w, 'europa_orbit', 'jupiter_perijove_capture', 0, { low: false });
    if ('unsupported' in l) throw new Error(l.unsupported);
    expect(l.dvKms).toBeCloseTo(4.75, 1); // joining it where it crosses Europa's orbit would be 18 km/s
    expect(l.notes.join()).toMatch(/high point/);
    const hop = liveLeg(w, 'jupiter_perijove_capture', 'jupiter_capture', 0, { low: false });
    if ('unsupported' in hop) throw new Error(hop.unsupported);
    expect(hop.dvKms).toBeCloseTo(0.56, 1); // one burn at the shared high point
  });
});
