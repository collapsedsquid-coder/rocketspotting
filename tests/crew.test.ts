import { describe, expect, it } from 'vitest';
import { checkPlan, walk } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { europaCrewRotation } from '../src/demo';
import { starter } from './helpers';

const sp = (s: string) => s.replace(/ /g, ' ');

describe('crew rotation to Europa with a rockhopper', () => {
  it('the Liburna can\'t land its train on Luna or lift it off (T/W under 0.8), and later runs come up 770 kg short leaving Luna; Callisto L2 lacks the LH2 for both visits today', () => {
    const g = starter();
    expect(validate(g).filter(i => i.level === 'error')).toEqual([]);
    const r = checkPlan(g, new L0Model(g.world), europaCrewRotation());
    // One Liburna (250 kN) against about 200 t on the Luna surface: thrust-to-weight 0.78, under 1.2.
    // On fuel, the first run flies (the rockhopper's tanks are still empty leaving Luna); later runs are 770 kg short.
    const p = r.hardwareProblems.map(sp);
    expect(p.filter(x => x.includes('thrust-to-weight')).map(x => x.replace(/: thrust-to-weight ([\d.]+).*/, ' $1'))).toEqual([
      "llo-luna_surface burn: can't land on Luna 0.78",
      "luna_surface-llo burn: can't lift off from Luna 0.77",
      "llo-luna_surface burn: can't land on Luna 0.78",
      "later runs: luna_surface-llo burn: can't lift off from Luna 0.78",
    ]);
    expect(p.filter(x => !x.includes('thrust-to-weight'))).toEqual(['later runs: llo-leo burn: short by 770 kg of LH2 even with full tanks and tenders (needs 58.6 t)']);
    expect(r.status).toBe('blocked');
    expect(r.fuelWarnings.some(w => w.includes('callisto_l2'))).toBe(true);
  });

  it('ferries 24 crew down and back in three trips each, fuelled from the methalox tender', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), europaCrewRotation(), 'hardware');
    const europa = r.rows.find(x => x.label === 'stay europa_orbit')!;
    const notes = sp(europa.notes.join('; '));
    expect(notes).toContain('24 crew down to europa_surface in 3 trips');
    expect(notes).toContain('24 crew up from europa_surface in 3 trips');
    expect(Object.keys(europa.propLeft)).not.toContain('methalox'); // the hopper's fuel isn't voyage propellant
    const parts = Object.fromEntries(europa.massParts.map(p => [p.label, p]));
    expect(parts['Rockhopper'].t).toBe(6); // cradle 2 t + rockhopper 4 t, one line
    expect(parts['Rockhopper'].contents!.rockhopper).toBe(4); // the rockhopper itself, shown in brackets
    expect(europa.consist).toEqual(['tender_lh2_225', 'crew_24', 'cradle_hopper', 'tender_mx_40']);
  });

  it('loads crew by berth, not by tonne', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), europaCrewRotation(), 'stock');
    expect(sp(r.rows.find(x => x.prep)!.notes.join())).toContain('load 24 crew');
    expect(sp(r.rows.at(-1)!.notes.join())).toContain('unload 24 crew'); // the closing stay: the crew home from Europa
  });
});

describe('crew rates on a rotation', () => {
  it('keeps posts at Europa for the season rather than counting heads per year, and gives the time crew spend aboard', async () => {
    const { crewRates } = await import('../src/planner/crew');
    const g = starter();
    const r = checkPlan(g, new L0Model(g.world), europaCrewRotation());
    const c = crewRates(r.later!.hardware)!;
    // Home (Luna) is not a post: people only come and go there.
    expect(c.places.map(p => p.node)).toEqual(['europa_surface']);
    const e = c.places[0];
    expect(e.net).toBe(0);
    expect(e.perCycle).toBe(24);
    expect(Math.round(e.tourD)).toBe(170); // down at the start of the Europa orbit stay, up at its end
    expect(e.posts).toBeCloseTo(24 * 170 / r.later!.hardware.totals.days, 6);
    expect(c.stretches.map(Math.round)).toEqual([1286, 1041]); // out (a long wait at LEO for the window), back
    expect(Math.round(c.underwayD)).toBe(2327);
  });
});
