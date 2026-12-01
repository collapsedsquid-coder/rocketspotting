import { describe, expect, it } from 'vitest';
import { checkPlan } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { arionPreciousMetals } from '../src/demo';
import { starter } from './helpers';
import type { Game, Voyage } from '../src/data/schema';

const check = (g: Game, v: Voyage) => checkPlan(g, new L0Model(g.world), v);

describe('the Arion: precious metals from the Moon to the ground on Earth', () => {
  it('is thrown by the long driver, corrects its aim, enters behind its own shell and lands 14.5 t', () => {
    const g = starter();
    expect(validate(g).filter(i => i.level !== 'info')).toEqual([]);
    const r = check(g, arionPreciousMetals());
    expect(r.hardwareProblems).toEqual([]);
    expect(r.hypotheticals).toEqual(['structure luna_driver_retro_1 (throws arion_precious_metals)']); // the long driver isn't built yet
    expect(r.activatable).toBe(false);
    const [load, throwRow, entry, landed] = r.hardware.rows;
    expect(load.massAfter).toBeCloseTo(20, 6); // exactly the long driver's limit
    expect(throwRow.dvExt).toBeCloseTo(2.52, 6);
    expect(throwRow.propUsed).toBe(0);
    expect(throwRow.durationD).toBeCloseTo(4.98, 6);
    expect(entry.dvExt).toBe(11);
    expect(entry.dvOwn).toBeCloseTo(0.05, 6);
    expect(entry.propUsed).toBeGreaterThan(0.29); // 50 m/s on 20 t at 330 s: about 300 kg of its 500
    expect(entry.propUsed).toBeLessThan(0.32);
    expect(landed.notes.join().replace(/ /g, ' ')).toContain('unload 14.5 t precious_metals');
  });

  it('lands under a parachute: no thrust-to-weight check on an entry, though 2 kN could never hold up 20 t', () => {
    const g = starter();
    const r = check(g, arionPreciousMetals());
    expect(r.hardwareProblems.join()).not.toContain('thrust-to-weight');
  });

  it('needs a shell to enter', () => {
    const g = starter();
    g.catalog.mover_classes.find(m => m.id === 'arion')!.aeroshell = false;
    expect(check(g, arionPreciousMetals()).hardwareProblems.join()).toContain('entering at 11 km/s needs an aeroshell');
  });

  it('needs a driver pointing the right way, strong enough and big enough', () => {
    const g = starter();
    const on = (assist: string): Voyage => { const v = arionPreciousMetals(); v.legs[0].launch_assist = assist; return v; };
    const farside = check(g, on('luna_driver_1')).hardwareProblems.join();
    expect(farside).toContain('points farside, but this route needs a retrograde throw');
    expect(farside).toContain('gives 2.4 km/s in metals mode, but the throw needs 2.52');
    g.catalog.facility_types.find(f => f.id === 'mass_driver_long')!.max_t = 18;
    expect(check(g, arionPreciousMetals()).hardwareProblems.join()).toContain("the train is 20 t, over luna_driver_retro_1's 18 t limit");
  });

  it('a voyage can fly a thrown variant only with an assist named on the leg', () => {
    const g = starter();
    const v = arionPreciousMetals();
    delete v.legs[0].launch_assist;
    expect(check(g, v).hardwareProblems.join()).toContain('a voyage flies it only if the leg names a launch_assist');
  });

  it('is built on the Moon from lunar metal and carbon and an Earth guidance pack; the smelter makes its cargo', () => {
    const g = starter();
    const a = g.catalog.mover_classes.find(m => m.id === 'arion')!;
    expect(a.category).toBe('slug');
    expect(a.build).toEqual({ at: 'arion_works', from: { metals: 2.5, carbon: 1.5, guidance_pack: 1 } });
    expect(g.catalog.facility_types.find(f => f.id === 'arion_works')!.site).toBe('surface');
    expect(g.catalog.facility_types.find(f => f.id === 'smelter')!.outputs).toEqual({ metals: 6, precious_metals: 0.05 });
  });
});
