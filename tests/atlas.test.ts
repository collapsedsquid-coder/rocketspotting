import { describe, expect, it } from 'vitest';
import { groups, nodeContents, nodeName, nodesOf, onSurface } from '../src/atlas';
import { starter } from './helpers';

describe('the Atlas', () => {
  it('groups bodies into planetary systems and named groupings, nearest the Sun first', () => {
    const g = starter();
    const list = groups(g.world);
    expect(list.map(x => x.name)).toEqual(['Venus system', 'Earth system', 'Near-Earth asteroids', 'Main belt', 'Jupiter system', 'Saturn system']);
    expect(list.find(x => x.id === 'jupiter')!.bodies.map(b => b.id)).toEqual(['jupiter', 'europa', 'callisto']); // the planet, then moons outward
  });

  it('splits a body\'s places into surface and space, and lists what is at a place', () => {
    const g = starter();
    const cal = nodesOf(g.world, 'callisto');
    expect(cal.filter(onSurface).map(n => n.id)).toEqual(['callisto_surface']);
    expect(cal.filter(n => !onSurface(n)).map(n => n.id)).toEqual(['callisto_l2']);
    const c = nodeContents(g, 'callisto_l2')!;
    expect(nodeName(g.world, 'callisto_l2')).toBe('Callisto L2');
    expect(c.structures.map(s => s.type)).toEqual(['habitat_24', 'ice_cracker', 'depot']);
    expect(c.stock.find(l => l.cargo === 'lh2')?.qty).toBe(120);
    expect(c.cars.map(x => x.type)).toEqual(['tender_mx_40']);
    expect(c.movers).toEqual([]);
    // The Kestrels work the Earth system: one at LEO, one at the Luna L2 station.
    expect(nodeContents(g, 'leo')!.movers.map(m => m.class)).toContain('kestrel');
    expect(nodeContents(g, 'luna_l2')!.movers.map(m => m.class)).toEqual(['kestrel', 'pelican', 'chert', 'montgolfiere']);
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
    const depot = g.world.structures.find(s => s.node === 'luna_l2')!;
    expect(depot.type).toBe('depot');
    expect(depot.hypothetical).toBeFalsy();
    const fuels = ['lh2', 'hydrolox', 'methalox'];
    const fuel = (n: string) => fuels.reduce((a, k) => a + Number((g.snapshot.stocks[n] as Record<string, number>)[k] ?? 0), 0);
    expect(fuel('luna_l2')).toBeGreaterThanOrEqual(2 * fuel('callisto_l2'));
  });
});
