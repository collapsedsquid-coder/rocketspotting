import { describe, expect, it } from 'vitest';
import { starter } from './helpers';
import { L0Model } from '../src/model/l0';
import { carsThatFit, consistStats, cycleEstimate, legPlan, livePlanner, moverGroup, storedPlanner } from '../src/planner/course';

describe('leg planner sums', () => {
  const g = starter();
  const m = new L0Model(g.world);
  it('a consist\'s Δv on full tanks counts its tenders as propellant', () => {
    const c = { mover: 'liburna', cars: [{ type: 'tender_lh2_60', cargo: 'lh2', qty: 60 }, { type: 'bulk_100', cargo: 'metals', qty: 100 }] };
    const s = consistStats(g.catalog, c);
    const lib = g.catalog.mover_classes.find(x => x.id === 'liburna')!;
    expect(s.propT).toBe((lib.modes.find(x => x.primary) ?? lib.modes[0]).tank_t! + 60);
    expect(s.cargoT).toBe(100);
    expect(s.dvKms).toBeGreaterThan(0);
    expect(consistStats(g.catalog, { ...c, cars: [{ type: 'bulk_100', cargo: 'metals', qty: 150 }] }).problems.join()).toContain('overfills');
    expect(carsThatFit(g.catalog, c)).toContain('tender_lh2_60');
  });
  it('a cradle carries its small craft, and its load is the craft\'s fuel', () => {
    const hop = g.catalog.mover_classes.find(x => x.id === 'rockhopper')!;
    const s = consistStats(g.catalog, { mover: 'kestrel', cars: [{ type: 'cradle_hopper', cargo: 'rockhopper', qty: 12 }] });
    expect(s.cargoT).toBeCloseTo(hop.dry_t + 12);
    expect(s.dryT).toBeCloseTo(g.catalog.mover_classes.find(x => x.id === 'kestrel')!.dry_t + 2);
    expect(consistStats(g.catalog, { mover: 'kestrel', cars: [{ type: 'cradle_hopper', cargo: 'rockhopper', qty: 20 }] }).problems.join()).toContain('overfills');
    expect(consistStats(g.catalog, { mover: 'kestrel', cars: [{ type: 'cradle_hopper', cargo: 'isopod', qty: 1 }] }).problems.join()).toContain("can't carry");
  });
  it('the mover\'s own tanks and hold count like cars: full tanks by default, the main drive\'s propellant as fuel', () => {
    const empty = consistStats(g.catalog, { mover: 'liburna', tanks: { ntr: { cargo: 'lh2', qty: 0 } }, cars: [] });
    expect(empty.propT).toBe(0);
    expect(consistStats(g.catalog, { mover: 'liburna', cars: [] }).propT).toBe(60);
    const hop = consistStats(g.catalog, { mover: 'rockhopper', hold: { cargo: 'crew', qty: 8 }, cars: [] });
    expect(hop.cargoT).toBeCloseTo(0.8);
    expect(consistStats(g.catalog, { mover: 'rockhopper', hold: { cargo: 'crew', qty: 9 }, cars: [] }).problems.join()).toContain('overfills the hold');
    // The Galea's MPD tank holds argon: carried, not the main drive's fuel.
    const galea = consistStats(g.catalog, { mover: 'galea', cars: [] });
    expect(galea.propT).toBe(60);
    expect(galea.cargoT).toBe(5);
  });
  it('groups movers for the picker', () => {
    const groupOf = (id: string) => moverGroup(g.catalog.mover_classes.find(x => x.id === id)!);
    expect([groupOf('liburna'), groupOf('kestrel'), groupOf('isopod'), groupOf('coracle'), groupOf('limax'), groupOf('birch'), groupOf('chert')])
      .toEqual(['long-haul', 'tug', 'lander', 'sail', 'slug', 'station', 'other']);
  });
  it('takes the plain Hohmann way on a high-thrust main drive, the spiral on a low-thrust one', () => {
    expect(legPlan(g.world, m, 'leo', 'callisto_l2', 0).variant).toBe('hohmann');
    expect(legPlan(g.world, m, 'luna_l2', 'ryugu_orbit', 0).variant).toBe('hohmann');
    const ion = g.catalog.mover_classes.find(c => { const p = c.modes.find(x => x.primary) ?? c.modes[0]; return p && ['ion', 'plasma', 'electrothermal'].includes(p.kind); });
    if (ion) expect(legPlan(g.world, m, 'leo', 'geo', 0, ion).variant).toBe('spiral');
    expect(legPlan(g.world, m, 'leo', 'geo', 0).variant).toBe('hohmann');
  });
  it('works legs out live from the orbits, anywhere to anywhere it can, else falls back to the stored edge', () => {
    const live = livePlanner(g.world, m, g.catalog, undefined);
    const ip = live('leo', 'callisto_l2', 0);
    expect(ip.source).toBe('live');
    expect(ip.dvKms).toBeGreaterThan(10); expect(ip.dvKms).toBeLessThan(12.5); // stored: 11.25
    expect(ip.windowPeriodD).toBeCloseTo(399, -1);
    expect(ip.nextOptimum).toBeGreaterThan(200);
    // No stored edge, but the orbits give an answer.
    expect(live('llo', 'callisto_l2', 0).source).toBe('live');
    expect(live('leo', 'luna_surface', 0).dvKms).toBeGreaterThan(5);
    // Three-body and atmospheric legs fall back to the stored edge.
    expect(live('luna_l2', 'llo', 0).source).toBe('stored');
    expect(live('earth_surface', 'leo', 0)).toMatchObject({ source: 'stored', dvKms: 9.4 });
    const c = cycleEstimate(['leo', 'callisto_l2'], 0, live)!;
    expect(c.periodD).toBeGreaterThan(2000);
  });
  it('costs each leg and estimates a cycle', () => {
    const l = legPlan(g.world, m, 'leo', 'llo', 0);
    expect(l.variant).toBeDefined();
    expect(l.dvKms).toBeGreaterThan(0);
    expect(legPlan(g.world, m, 'llo', 'callisto_l2', 0).variant).toBeUndefined();
    const c = cycleEstimate(['leo', 'llo'], 0, storedPlanner(g.world, m))!;
    expect(c.closed).toBe(false);
    expect(c.loop).toEqual(['leo', 'llo', 'leo']);
    expect(c.periodD).toBeGreaterThan(0);
  });
});
