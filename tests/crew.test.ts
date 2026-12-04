import { describe, expect, it } from 'vitest';
import { checkPlan, walk } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { europaCrewRotation } from '../src/demo';
import { starter } from './helpers';

const sp = (s: string) => s.replace(/ /g, ' ');

describe('crew rotation to Europa with a rockhopper', () => {
  it('the Liburna waits in low lunar orbit while the Rockhopper brings the crew up and takes them home, fuelled from the Spruce there; Callisto L2 lacks the LH2 for both visits today', () => {
    const g = starter();
    expect(validate(g).filter(i => i.level === 'error')).toEqual([]);
    const r = checkPlan(g, new L0Model(g.world), europaCrewRotation());
    // It used to land the whole train on Luna: one Liburna against about 195 t on the surface, T/W 0.8.
    // Not viable since Europa's landing and climb were worked out properly (1.64 and 1.56 km/s, were 1.4).
    expect(r.hardwareProblems.map(sp)).toEqual(['stay europa_orbit: the Rockhopper runs 1.4 t of methalox short over 3 trips (needs 24.2 t)']);
    expect(r.hardware.rows.some(x => x.label.includes('luna_surface') && x.kind !== 'stay')).toBe(false);
    expect(r.status).not.toBe('ok');
    expect(r.fuelWarnings.some(w => w.includes('callisto_l2'))).toBe(true);
    const llo = r.hardware.rows.filter(x => x.label === 'stay llo').map(x => sp(x.notes.join('; ')));
    expect(llo[0]).toContain('24 crew up from luna_surface in 3 trips');
    expect(llo[1]).toContain('24 crew down to luna_surface in 3 trips');
    expect(llo[1]).toContain('24 crew up from luna_surface in 3 trips');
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
    expect(parts['Rockhopper (carried)'].t).toBe(4); // docked on a small coupler: just the rockhopper
    expect(parts['Rockhopper (carried)'].contents!.rockhopper).toBe(4); // the rockhopper itself, shown in brackets
    expect(europa.consist).toEqual(['tender_lh2_225', 'crew_24', 'rockhopper', 'tender_mx_40']);
  });

  it('loads crew by berth, not by tonne', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), europaCrewRotation(), 'stock');
    expect(sp(r.rows.find(x => x.prep)!.notes.join())).toContain('24 crew up from luna_surface in 3 trips'); // eight a trip: the Rockhopper's seats
    expect(sp(r.rows.at(-1)!.notes.join())).toContain('24 crew down to luna_surface in 3 trips'); // the closing stay: the crew home from Europa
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
    expect(c.stretches.map(Math.round)).toEqual([1278, 1040]); // out (a long wait at LEO for the window), back
    expect(Math.round(c.underwayD)).toBe(2317);
  });
});
