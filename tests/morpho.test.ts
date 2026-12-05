import { describe, expect, it } from 'vitest';
import { checkPlan } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { morphoPreciousMetals } from '../src/demo';
import { starter } from './helpers';
import type { Game, Voyage } from '../src/data/schema';

const check = (g: Game, v: Voyage) => checkPlan(g, new L0Model(g.world), v);

describe('the Morpho: precious metals from the Moon to the ground on Earth', () => {
  it('is thrown by the long driver, corrects its aim, enters behind its own shell and lands 13.8 t', () => {
    const g = starter();
    expect(validate(g).filter(i => i.level !== 'info')).toEqual([]);
    const r = check(g, morphoPreciousMetals());
    expect(r.hardwareProblems).toEqual([]);
    expect(r.hypotheticals).toEqual([]);
    expect(morphoPreciousMetals().operation).toBe('Project Ea-Nasir'); // a project: ongoing, with no end date
    expect(r.activatable).toBe(true);
    // One leg: thrown, five days down, and in through the air on its own shell, correcting its aim on the way.
    const [load, down, landed] = r.hardware.rows;
    expect(load.massAfter).toBeCloseTo(20, 6); // exactly the long driver's limit
    expect(down.dvExt).toBeCloseTo(2.52 + 11, 6);
    expect(down.durationD).toBe(6);
    expect(down.dvOwn).toBeCloseTo(0.05, 6);
    expect(down.propUsed).toBeGreaterThan(0.29); // 50 m/s on 20 t at 330 s: about 300 kg of its 500
    expect(down.propUsed).toBeLessThan(0.32);
    expect(down.notes.join()).toMatch(/thrown by luna_driver_retro_1.*atmospheric entry at 11 km\/s/);
    expect(landed.notes.join().replace(/ /g, ' ')).toContain('unload 13.8 t precious metals');
  });

  it('lands under a parachute: no thrust-to-weight check on an entry, though 2 kN could never hold up 20 t', () => {
    const g = starter();
    const r = check(g, morphoPreciousMetals());
    expect(r.hardwareProblems.join()).not.toContain('thrust-to-weight');
  });

  it('needs a shell to enter', () => {
    const g = starter();
    g.catalog.mover_classes.find(m => m.id === 'morpho')!.aeroshell = false;
    expect(check(g, morphoPreciousMetals()).hardwareProblems.join()).toContain('entering at 11 km/s needs an aeroshell');
  });

  it('needs a driver pointing the right way, strong enough and big enough', () => {
    const g = starter();
    const on = (assist: string): Voyage => { const v = morphoPreciousMetals(); v.legs[0].launch_assist = assist; return v; };
    const farside = check(g, on('luna_driver_1')).hardwareProblems.join();
    expect(farside).toContain('points farside, but this route needs a retrograde throw');
    expect(farside).toContain('gives 2.4 km/s in metals mode, but the throw needs 2.52');
    g.catalog.facility_types.find(f => f.id === 'mass_driver_long')!.max_t = 18;
    expect(check(g, morphoPreciousMetals()).hardwareProblems.join()).toContain("the train is 20 t, over luna_driver_retro_1's 18 t limit");
  });

  it('a voyage can fly a thrown variant only with an assist named on the leg', () => {
    const g = starter();
    const v = morphoPreciousMetals();
    delete v.legs[0].launch_assist;
    expect(check(g, v).hardwareProblems.join()).toContain('a voyage flies it only if the leg names a launch_assist');
  });

  it('is built on the Moon mostly from lunar glass fibre, with metal, a little carbon and an Earth guidance pack; the smelter makes its cargo', () => {
    const g = starter();
    const a = g.catalog.mover_classes.find(m => m.id === 'morpho')!;
    expect(a.category).toBe('aerosled');
    expect(a.build).toEqual({ at: 'morpho_works', from: { metals: 1.5, glass_fibers: 2.7, carbon: 0.5, guidance_pack: 1 } });
    expect(g.catalog.facility_types.find(f => f.id === 'morpho_works')!.site).toBe('surface');
    expect(g.catalog.facility_types.find(f => f.id === 'smelter')!.outputs).toEqual({ metals: 6, precious_metals: 0.05 });
    // The recipe adds up to the dry mass, and a full Morpho is the long driver's 20 t.
    expect(Object.values(a.build!.from).reduce((x, y) => x + y, 0)).toBeCloseTo(a.dry_t, 6);
    expect(a.dry_t + a.modes[0].tank_t! + a.hold!.capacity_t!).toBeCloseTo(20, 6);
    // Its glass fibre comes from regolith: a mine digs it, a kiln draws it into fibre.
    expect(g.catalog.facility_types.find(f => f.id === 'fibre_kiln')).toMatchObject({ inputs: { regolith: 2.2 }, outputs: { glass_fibers: 2 } });
    expect(g.world.structures.filter(s => s.node === 'luna_surface').map(s => s.type)).toEqual(expect.arrayContaining(['regolith_mine', 'fibre_kiln', 'morpho_works']));
    // The mine feeds every silicon product on the Moon: the kiln and the satellite works, with room to spare.
    const f = (id: string) => g.catalog.facility_types.find(x => x.id === id)!;
    expect(f('satellite_works').inputs).toMatchObject({ regolith: 3 });
    expect(f('regolith_mine').outputs!.regolith).toBeGreaterThan(f('fibre_kiln').inputs!.regolith + f('satellite_works').inputs!.regolith);
  });
});
