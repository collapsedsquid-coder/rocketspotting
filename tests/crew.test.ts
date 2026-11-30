import { describe, expect, it } from 'vitest';
import { checkPlan, walk } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { europaCrewRotation } from '../src/demo';
import { starter } from './helpers';

const sp = (s: string) => s.replace(/ /g, ' ');

describe('crew rotation to Europa with a rockhopper', () => {
  it('comes up half a tonne short leaving Luna, which has no LH2; Callisto L2 lacks the LH2 for both visits today', () => {
    const g = starter();
    expect(validate(g).filter(i => i.level === 'error')).toEqual([]);
    const r = checkPlan(g, new L0Model(g.world), europaCrewRotation());
    expect(r.hardwareProblems.map(sp)).toEqual(['llo-leo burn: short by 489 kg of LH2 even with full tanks and tenders (needs 58.3 t)']);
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
    expect(sp(r.rows[0].notes.join())).toContain('load 24 crew');
    expect(sp(r.rows[0].notes.join())).toContain('unload 24 crew'); // the last crew, home from Europa
  });
});
