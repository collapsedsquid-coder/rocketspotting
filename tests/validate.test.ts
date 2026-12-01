import { describe, expect, it } from 'vitest';
import { validate } from '../src/data/validate';
import { parseFile, LoadError, toBundle, loadGame } from '../src/data/load';
import { starter } from './helpers';

describe('milestone 1: load and validate', () => {
  it('the starter scenario has no errors', () => {
    const errors = validate(starter()).filter(i => i.level === 'error');
    expect(errors).toEqual([]);
  });

  it('names a broken reference', () => {
    const g = starter();
    g.world.edges.find(e => e.id === 'leo-llo')!.to = 'lol';
    const errors = validate(g).filter(i => i.level === 'error');
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some(e => e.message.includes('lol') && e.where.includes('leo-llo'))).toBe(true);
  });

  it('refuses a structure on the wrong kind of site', () => {
    const g = starter();
    g.world.structures.push({ id: 'bad', type: 'gas_giant_lifter', node: 'leo' });
    expect(validate(g).some(i => i.level === 'error' && i.where.includes('bad'))).toBe(true);
  });

  it('rejects wrong schema versions and non-JSON', () => {
    expect(() => parseFile('{"file":"world","schema_version":"9"}')).toThrow(LoadError);
    expect(() => parseFile('not json')).toThrow(LoadError);
  });

  it('a save bundle round-trips', () => {
    const g = starter();
    const text = JSON.stringify(toBundle(g));
    const back = loadGame([{ name: 'save.json', text }]);
    expect(back).toEqual(g);
  });
});

describe('operations', () => {
  it('the Europa drilling voyages belong to Operation Laelaps', async () => {
    const { demoVoyages } = await import('../src/demo');
    const laelaps = demoVoyages().filter(v => v.operation === 'Operation Laelaps').map(v => v.id).sort();
    expect(laelaps).toEqual(['callisto_ice_hauler', 'callisto_ice_hauler_galea', 'deuterium_via_earth', 'deuterium_via_venus', 'europa_crew_rotation', 'heron_delivery', 'heron_driller_to_europa', 'heron_hydrolox_to_europa_orbit', 'heron_metals_europa', 'heron_metals_via_europa_orbit', 'kestrel_delivery', 'oberth_to_callisto']);
  });
});

describe('operation descriptions', () => {
  it('the Moon\'s L2 supply runs are Operation Rebis, the solar power satellite work', async () => {
    const { demoVoyages, demoOperations } = await import('../src/demo');
    expect(demoVoyages().filter(v => v.operation === 'Operation Rebis').map(v => v.id).sort()).toEqual(['kestrel_luna_shuttle', 'kestrel_luna_shuttle_3t']);
    expect(demoOperations().find(o => o.name === 'Operation Rebis')!.description).toMatch(/solar power satellites.*Not fully implemented/);
  });

  it('the Plumbatae probes are Operation Vanguard, and every example operation says what it is for', async () => {
    const { demoVoyages, demoOperations } = await import('../src/demo');
    expect(demoVoyages().filter(v => v.operation === 'Operation Vanguard').map(v => v.id).sort()).toEqual(['probe_jupiter_flyby', 'probe_jupiter_orbit']);
    for (const op of demoOperations()) expect(op.description?.length).toBeGreaterThan(20);
  });

  it('two operations with the same name are an error', () => {
    const g = starter();
    g.plans.operations = [{ name: 'Operation Laelaps' }, { name: 'Operation Laelaps', description: 'again' }];
    expect(validate(g).some(i => i.level === 'error' && i.message.includes('same name'))).toBe(true);
  });
});

describe('snapshot ids', () => {
  it('two cars with one id, or a car coupled to a mover that isn\'t there, are errors', () => {
    const g = starter();
    g.snapshot.cars.push({ ...g.snapshot.cars[0] });
    g.snapshot.cars.push({ id: 'car_x', type: 'ore_pod_40', at: { mover: 'nobody' }, contents: {} });
    const msgs = validate(g).filter(i => i.level === 'error').map(i => i.message).join(' | ');
    expect(msgs).toContain(`two cars with the id ${g.snapshot.cars[0].id}`);
    expect(msgs).toContain('no mover nobody to be coupled to');
  });
});
