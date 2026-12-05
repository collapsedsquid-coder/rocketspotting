import { describe, expect, it } from 'vitest';
import { groups, nodeContents, nodeName, nodesOf, onSurface } from '../src/atlas';
import { cryoCapacity, heldAt, stationAt, stationCars, stationMovers } from '../src/data/stations';
import { starter } from './helpers';

describe('the Atlas', () => {
  it('groups bodies into planetary systems and named groupings, nearest the Sun first', () => {
    const g = starter();
    const list = groups(g.world);
    expect(list.map(x => x.name)).toEqual(['Mercury system', 'Venus system', 'Earth system', 'Near-Earth asteroids', 'Mars system', 'Main belt', 'Jupiter system', 'Saturn system', 'Uranus system', 'Neptune system', 'Kuiper belt']);
    expect(list.find(x => x.id === 'jupiter')!.bodies.map(b => b.id)).toEqual(['jupiter', 'thebe', 'io', 'europa', 'ganymede', 'callisto', 'himalia', 'elara']); // the planet, then moons outward
  });

  it('splits a body\'s places into surface and space, and lists what is at a place', () => {
    const g = starter();
    const cal = nodesOf(g.world, 'callisto');
    expect(cal.filter(onSurface).map(n => n.id)).toEqual(['callisto_surface']);
    expect(cal.filter(n => !onSurface(n)).map(n => n.id)).toEqual(['callisto_l2', 'callisto_orbit']);
    const c = nodeContents(g, 'callisto_l2')!;
    expect(nodeName(g.world, 'callisto_l2')).toBe('Callisto L2');
    // In space, the station is a mover; its cars' contents are the place's store.
    expect(c.structures).toEqual([]);
    expect(c.movers.map(m => m.class)).toEqual(['birch', 'birch']); // the second one bare
    expect(c.stock.find(l => l.cargo === 'lh2')?.qty).toBe(120);
    expect(c.cars).toEqual([]); // no car stands on its own in space: the idle methalox tender is parked on the station
    // The Kestrels work the Earth system: one at LEO, one at the Luna L2 station.
    expect(nodeContents(g, 'leo')!.movers.map(m => m.class)).toContain('kestrel');
    expect(nodeContents(g, 'luna_l2')!.movers.map(m => m.class)).toEqual(['kestrel', 'isambard', 'chert', 'dray', 'birch']);
  });
});

describe('hypothetical things in the Atlas', () => {
  it('are counted and listed apart from real ones', async () => {
    const { withHypotheticalDumps } = await import('../src/demo');
    const { tally } = await import('../src/atlas');
    const g = withHypotheticalDumps(starter());
    const venus = nodeContents(g, 'venus_orbit')!;
    expect(venus.stock).toEqual([]); // nothing real
    expect(venus.unlimited).toBe(true); // the hypothetical dump is a source and sink for anything
    const t = tally(g, ['venus_orbit']);
    expect(t.real.structures).toBe(0);
    expect(t.hypothetical.structures).toBe(1);
    const leo = nodeContents(g, 'leo')!;
    expect(leo.stock.some(l => l.hypothetical)).toBe(false); // a real depot's stock stays real
  });
});

describe('Luna L2', () => {
  it('is a real station with at least twice the fuel of Callisto L2', () => {
    const g = starter();
    expect(nodeName(g.world, 'luna_l2')).toBe('Luna L2');
    const [station] = stationMovers(g, 'luna_l2');
    expect(station.class).toBe('birch');
    expect(stationAt(g, 'luna_l2')).toBe(true);
    // Its cars are large, no ship's couplers take them, but for the methalox plant module, a light one on a standard coupler.
    expect(stationCars(g, 'luna_l2').map(c => g.catalog.car_types.find(t => t.id === c.type)!.coupler ?? 'standard')).toEqual(['large', 'large', 'large', 'large', 'large', 'standard', 'large']);
    const fuels = ['lh2', 'hydrolox', 'methalox'];
    const fuel = (n: string) => fuels.reduce((a, k) => a + Number(heldAt(g, n)[k] ?? 0), 0);
    expect(fuel('luna_l2')).toBeGreaterThanOrEqual(2 * fuel('callisto_l2'));
    expect(cryoCapacity(g, 'luna_l2')).toBe(1000); // two 500 t tanks, as the depot held
  });
});
