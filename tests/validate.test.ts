import { describe, expect, it } from 'vitest';
import { validate } from '../src/data/validate';
import { parseFile, LoadError, toBundle, loadGame } from '../src/data/load';
import { stationCars } from '../src/data/stations';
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
    expect(laelaps).toEqual(['callisto_ice_hauler', 'callisto_ice_hauler_galea', 'deuterium_via_earth', 'deuterium_via_venus', 'europa_crew_rotation', 'heron_delivery', 'heron_driller_to_europa', 'heron_hydrolox_to_europa_orbit', 'heron_metals_europa', 'heron_metals_via_europa_orbit', 'kestrel_delivery']);
  });
});

describe('operation descriptions', () => {
  it('the Moon\'s L2 supply runs are Project Rebis, the solar power satellite work', async () => {
    const { demoVoyages, demoOperations } = await import('../src/demo');
    expect(demoVoyages().filter(v => v.operation === 'Project Rebis').map(v => v.id).sort()).toEqual(['kestrel_luna_shuttle', 'kestrel_luna_shuttle_3t', 'rebis_isambard_to_geo', 'rebis_kestrel_catch']);
    expect(demoOperations().find(o => o.name === 'Project Rebis')!.description).toMatch(/solar power satellites.*Not fully simulated/);
  });

  it('the Plumbatae probe is Operation Vanguard, and every example operation says what it is for', async () => {
    const { demoVoyages, demoOperations } = await import('../src/demo');
    expect(demoVoyages().filter(v => v.operation === 'Operation Vanguard').map(v => v.id).sort()).toEqual(['probe_jupiter_flyby']);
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

describe('Project Phlogiston: carbon for the Moon', () => {
  it('the methalox plants balance: methane and water in, methalox and spare LH2 out, ton for ton, on the Moon and at L2', () => {
    const g = starter();
    expect(g.catalog.facility_types.some(t => t.id === 'hydromethanator')).toBe(false);
    const f = g.catalog.facility_types.find(t => t.id === 'methalox_plant')!;
    const sum = (o: Record<string, number> = {}) => Object.values(o).reduce((a, b) => a + b, 0);
    expect(sum(f.inputs)).toBeCloseTo(sum(f.outputs), 6);
    expect(Object.keys(f.inputs!).sort()).toEqual(['methane', 'water']);
    expect(f.outputs!.methalox / f.inputs!.methane).toBeCloseTo(4.6, 6); // methalox at 3.6 t of oxygen to each tonne of methane
    // On the Moon, a structure; at L2, a module car on the station.
    expect(g.world.structures.filter(s => s.type === 'methalox_plant').map(s => s.node)).toEqual(['luna_surface']);
    expect(stationCars(g, 'luna_l2').map(c => c.type)).toContain('station_methalox_module');
    expect(g.catalog.car_types.find(c => c.id === 'station_methalox_module')!.equipment).toEqual(['methalox_plant']);
  });
  it('a Montgolfière hauls 40 t of methane from Ryugu to L2 by sail, about a year round trip, on no propellant but argon for corrections', async () => {
    const { montgolfiereMethaneRun } = await import('../src/demo');
    const { checkPlan } = await import('../src/planner/walk');
    const { L0Model } = await import('../src/model/l0');
    const g = starter();
    const m = g.catalog.mover_classes.find(x => x.id === 'montgolfiere')!;
    expect(m).toMatchObject({ category: 'utility', dry_t: 7, max_cars: 0, hold: { capacity_t: 40, holds: ['methane'] } });
    const r = checkPlan(g, new L0Model(g.world), montgolfiereMethaneRun());
    expect(r.status).toBe('ok');
    const transits = r.hardware.rows.filter(x => x.kind === 'transit');
    expect(transits.map(x => x.durationD)).toEqual([300, 420]);
    expect(Object.keys(r.hardware.totals.propUsedBy)).toEqual(['argon']);
    expect(g.snapshot.movers.find(x => x.id === 'mgf_01')!.at).toEqual({ node: 'luna_l2' });
  });
  it('a mining rig digs the ore its asteroid is made of; Ryugu has a Blue Dragon refining methane into its tank, and loose ore', () => {
    const g = starter();
    const rig = g.catalog.facility_types.find(t => t.id === 'mining_rig')!;
    expect(rig.outputs).toEqual({ m_ore: 1.5 });
    expect(rig.outputs_by_tag).toEqual({ carbonaceous: { c_ore: 1.5 }, stony: { regolith: 1.5 } });
    const dragon = g.snapshot.movers.find(m => m.id === 'bdr_01')!;
    expect(dragon).toMatchObject({ class: 'blue_dragon', at: { node: 'ryugu_orbit' } });
    expect(g.snapshot.cars.filter(c => 'mover' in c.at && c.at.mover === 'bdr_01').map(c => c.type)).toEqual(['methane_refinery', 'cryo_tank_40']);
    // The Chert it replaced has gone home to L2 with its rig.
    expect(g.snapshot.movers.find(m => m.id === 'cht_02')!.at).toEqual({ node: 'luna_l2' });
    // Ryugu is no station: only loose ore lies there; the Dragon's methane is in its own tank.
    expect(g.snapshot.stocks.ryugu_orbit).toEqual({ c_ore: 80 });
    expect(g.snapshot.cars.find(c => c.id === 'car_0031')!.contents).toEqual({ methane: 40 });
    // The refinery digs its own ore and makes methane only on a carbonaceous body: 75% carbon against the ore's 4%.
    const ref = g.catalog.facility_types.find(t => t.id === 'methane_refinery')!;
    expect(ref.outputs).toEqual({});
    expect(ref.outputs_by_tag!.carbonaceous.methane).toBeCloseTo(0.48, 6);
    expect(g.catalog.mover_classes.find(m => m.id === 'blue_dragon')).toMatchObject({ category: 'slug', dry_t: 9, max_cars: 4 });
    expect(g.snapshot.stocks.luna_surface).toMatchObject({ carbon: 40, methane: 20 });
  });
  it('a facility naming an unknown cargo, even under outputs_by_tag, is an error', () => {
    const g = starter();
    g.catalog.facility_types.find(t => t.id === 'mining_rig')!.outputs_by_tag = { carbonaceous: { soot: 1 } };
    const errors = validate(g).filter(i => i.level === 'error');
    expect(errors.some(e => e.where.includes('outputs_by_tag.carbonaceous') && e.message.includes('soot'))).toBe(true);
  });
  it('the chewer turns carbonaceous ore into carbon (about 4%), water, sulfur, metals and clay, mass for mass', () => {
    const g = starter();
    const f = g.catalog.facility_types.find(t => t.id === 'chewer')!;
    const sum = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
    expect(f.inputs).toEqual({ c_ore: 10, lh2: 0.09 });
    expect(f.outputs!.carbon / f.inputs!.c_ore).toBeCloseTo(0.04, 6);
    expect(sum(f.outputs!)).toBeCloseTo(sum(f.inputs!), 1);
    expect(g.world.structures.some(s => s.type === 'chewer' && s.node === 'luna_surface')).toBe(true);
    // Every ore goes in an ore pod.
    const pod = g.catalog.car_types.find(c => c.id === 'ore_pod_40')!;
    expect(pod.holds).toEqual(['ore']);
    expect(g.catalog.class_groups.ore).toEqual(['m_ore', 'c_ore', 'regolith']);
  });
});

describe('owners', () => {
  it('every mover and car has an owner: the player\'s, except Ixion Lines\' Liburna and its two cars at LEO', () => {
    const g = starter();
    const others = [...g.snapshot.movers, ...g.snapshot.cars].filter(x => x.owner !== 'player').map(x => `${x.id} ${x.owner}`);
    expect(others).toEqual(['lib_04 Ixion Lines', 'car_0028 Ixion Lines', 'car_0029 Ixion Lines']);
    delete (g.snapshot.movers[0] as { owner?: string }).owner;
    expect(validate(g).some(i => i.level === 'error' && i.where === 'snapshot.movers[lib_01].owner')).toBe(true);
  });
  it('a voyage belongs to the player unless it says otherwise, and only its owner can change it', async () => {
    const { canManipulate, ownerOf } = await import('../src/data/schema');
    const { demoVoyages, ixionIapetusRun } = await import('../src/demo');
    expect(demoVoyages().filter(v => !canManipulate(v)).map(v => v.id)).toEqual(['ixion_iapetus_run']);
    expect(ownerOf(ixionIapetusRun())).toBe('Ixion Lines');
    expect(canManipulate(ixionIapetusRun(), 'Ixion Lines')).toBe(true);
  });
});

describe('the L2 shipyard', () => {
  it('builds Cherts and limaxes from lunar metal and cores from Earth, and their dry mass adds up', () => {
    const g = starter();
    for (const id of ['chert', 'limax']) {
      const mc = g.catalog.mover_classes.find(m => m.id === id)!;
      expect(mc.build?.at).toBe('shipyard');
      expect(Object.values(mc.build!.from).reduce((a, b) => a + b, 0)).toBe(mc.dry_t);
      for (const [k, q] of Object.entries(mc.build!.from)) {
        const piece = g.catalog.cargo_types.find(c => c.id === k)!.piece_t;
        if (piece) expect(q % piece).toBe(0);
      }
    }
    expect(g.catalog.mover_classes.find(m => m.id === 'chert')!.modes[0].propellant).toBe('argon');
    // The yard is a module car on the L2 station.
    expect(stationCars(g, 'luna_l2').map(c => c.type)).toContain('station_yard_module');
  });
  it('a build recipe naming an unknown cargo or facility is an error', () => {
    const g = starter();
    g.catalog.mover_classes.find(m => m.id === 'limax')!.build = { at: 'moon_yard', from: { unobtainium: 1 } };
    const where = validate(g).filter(i => i.level === 'error').map(i => i.where);
    expect(where).toEqual(expect.arrayContaining(['catalog.mover_classes[limax].build.at', 'catalog.mover_classes[limax].build.from']));
  });
});

describe('mover categories', () => {
  it('every starter mover has a known category', async () => {
    const { MOVER_CATEGORIES } = await import('../src/data/schema');
    const g = starter();
    const by = (cat: string) => g.catalog.mover_classes.filter(m => m.category === cat).map(m => m.id).sort();
    expect(g.catalog.mover_classes.every(m => m.category && m.category in MOVER_CATEGORIES)).toBe(true);
    expect(by('long-haul')).toEqual(['dromon', 'galea', 'liburna']);
    expect(by('utility')).toEqual(['chert', 'coracle', 'montgolfiere', 'weevil']);
    expect(by('slug')).toEqual(['blue_dragon', 'limax']);
    expect(by('aerosled')).toEqual(['pappus']);
  });
  it('a missing or unknown category is a warning', () => {
    const g = starter();
    g.catalog.mover_classes[0].category = 'cruiser';
    delete g.catalog.mover_classes[1].category;
    const w = validate(g).filter(i => i.level === 'warning').map(i => i.where);
    expect(w).toEqual(expect.arrayContaining(['catalog.mover_classes[liburna].category', 'catalog.mover_classes[galea].category']));
  });
});

describe('notional L-points', () => {
  it('are L-points with no edges, shown but never a stop: no live sums to or from them', async () => {
    const { L0Model } = await import('../src/model/l0');
    const { livePlanner } = await import('../src/planner/course');
    const g = starter();
    const notional = g.world.nodes.filter(n => n.notional);
    expect(notional.map(n => n.id)).toEqual(expect.arrayContaining(['janus_l1', 'epimetheus_l2', 'hyperion_l1']));
    expect(notional.every(n => n.kind === 'lpoint')).toBe(true);
    expect(validate(g).filter(i => i.level === 'error')).toEqual([]);
    const live = livePlanner(g.world, new L0Model(g.world), g.catalog, undefined);
    expect(live('titan_orbit', 'hyperion_l1', 0).variant).toBeUndefined();
    g.world.edges.push({ id: 'x', from: 'titan_orbit', to: 'hyperion_l1', kind: 'local', variants: [{ id: 'direct', dv_kms: 1, time_d: 1 }] });
    expect(validate(g).map(i => i.message)).toContain('hyperion_l1 is notional: no edges to or from it');
  });
});
