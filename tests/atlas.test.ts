import { describe, expect, it } from 'vitest';
import { groups, nodeContents, nodeName, nodesOf, onSurface } from '../src/atlas';
import { starter } from './helpers';

describe('the Atlas', () => {
  it('groups bodies into planetary systems and named groupings, nearest the Sun first', () => {
    const g = starter();
    const list = groups(g.world);
    expect(list.map(x => x.name)).toEqual(['Venus system', 'Earth system', 'Main belt', 'Jupiter system', 'Saturn system']);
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
    expect(c.movers.map(m => m.class)).toEqual(['kestrel', 'kestrel']);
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
