import { describe, expect, it } from 'vitest';
import { checkPlan, walk } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { validate } from '../src/data/validate';
import { starter } from './helpers';
import { couple, europaCrewRotation, moonRun } from '../src/demo';

describe('cars are coupled in the setup and named by handle', () => {
  it('a voyage starts with its movers only', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), moonRun(2), 'hardware');
    expect(r.initial.consist).toEqual([]);
    expect(r.rows[0].consist).toEqual(['tender_lh2_60', 'tender_lh2_60', 'bulk_100']); // after the setup stay
    expect(r.rows[0].notes.join()).toContain('couple');
  });

  it('later runs keep the cars the setup coupled, without coupling them again', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), europaCrewRotation(), 'hardware', 'later');
    expect(r.initial.consist).toEqual(['tender_lh2_225', 'crew_24', 'cradle_hopper', 'tender_mx_40']);
    expect(r.rows.flatMap(x => x.notes).join()).not.toContain('couple');
  });

  it('orders name cars by handle, or by position as a fallback', () => {
    const g = starter();
    const v = moonRun(1);
    const st = v.setup.phases[0];
    if (st.type !== 'stay') throw new Error('setup stay');
    st.ops = [couple('tender_lh2_60', 'lh2'), couple('bulk_100', 'bulk'), { op: 'refuel' }, { op: 'load', car: 1, cargo: 'metals', qty: 100 }];
    expect(walk(g, new L0Model(g.world), v, 'hardware').rows[0].notes.join().replace(/ /g, ' ')).toContain('load 100 t metals');
  });

  it('an unknown handle or a handle used twice is a hardware problem', () => {
    const g = starter();
    const v = moonRun(1);
    const st = v.setup.phases[0];
    if (st.type !== 'stay') throw new Error('setup stay');
    st.ops = [couple('tender_lh2_60', 'lh2'), couple('bulk_100', 'lh2'), { op: 'load', car: 'cargo', cargo: 'metals', qty: 100 }];
    const r = checkPlan(g, new L0Model(g.world), v);
    expect(r.hardwareProblems.join()).toContain("two cars called 'lh2'");
    expect(r.hardwareProblems.join()).toContain("load: no 'cargo' in the train");
  });

  it('the validator checks couple orders name a known car type or mover class', () => {
    const g = starter();
    const v = moonRun(1);
    const st = v.setup.phases[0];
    if (st.type !== 'stay') throw new Error('setup stay');
    st.ops = [couple('tender_unobtainium', 'x')];
    g.plans.voyages.push(v);
    expect(validate(g).some(i => i.level === 'error' && i.message.includes('unknown car type or mover class "tender_unobtainium"'))).toBe(true);
  });
});
