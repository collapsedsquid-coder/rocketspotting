import { describe, expect, it } from 'vitest';
import { crossingRule, datedLeg, resolveRule, ruleStats, serviceVoyage } from '../src/planner/services';
import { fixedTransfer, liveLeg } from '../src/model/live';
import { checkPlan, walk } from '../src/planner/walk';
import { validate } from '../src/data/validate';
import { L0Model } from '../src/model/l0';
import type { Service } from '../src/data/schema';
import { starter } from './helpers';

describe('services: legs as rules, each run its own dates', () => {
  it('a faster crossing as a rule gives back its dates, and moves on with the windows', () => {
    const w = starter().world;
    const win = liveLeg(w, 'leo', 'mars_orbit', 0, { low: false }) as { departDay: number; tripDays: number; periodD: number };
    const depart = win.departDay - 20, tof = win.tripDays * 0.8;
    const rule = crossingRule(w, 'leo', 'mars_orbit', depart, tof)!;
    expect(rule.when).toBe('window');
    expect(rule.offset_d).toBeCloseTo(-20, 0);
    expect(rule.tof_scale).toBeCloseTo(0.8, 2);
    const back = resolveRule(w, 'leo', 'mars_orbit', 0, rule)!;
    expect(back.depart).toBeCloseTo(depart, 0);
    expect(back.tof).toBeCloseTo(tof, 0);
    // Ready after this window: the next one, a synodic period on.
    const later = resolveRule(w, 'leo', 'mars_orbit', depart + 5, rule)!;
    expect(later.depart - depart).toBeGreaterThan(700);
    expect(fixedTransfer(w, 'leo', 'mars_orbit', later.depart, later.tof)).toBeDefined();
    // Over 20 runs Mars's windows differ: the rule's Δv varies, the worst well over the best.
    const st = ruleStats(w, 'leo', 'mars_orbit', 0, rule, 20)!;
    expect(st.dvs.length).toBe(20);
    expect(st.max - st.min).toBeGreaterThan(0.5);
  });

  it('a service flies its rules and best lineups each run, and refuses dated legs', () => {
    const g = starter();
    const svc: Service = {
      id: 'lunar-jupiter', movers: ['liburna'], trains: [{ id: 't1', status: 'draft' }, { id: 't2', status: 'draft' }],
      setup: { phases: [{ type: 'stay', node: 'llo', duration_d: 1, ops: [{ op: 'couple', car_type: 'tender_lh2_225', as: 'lh2' }, { op: 'refuel' }] }] },
      legs: [
        { from: 'llo', to: 'leo', pass: { kind: 'fall', lineup: 'best' }, phases: [] },
        { from: 'leo', to: 'callisto_l2', phases: [{ type: 'stay', node: 'callisto_l2', duration_d: 0, ops: [{ op: 'refuel' }] }] },
        { from: 'callisto_l2', to: 'leo', pass: { kind: 'fall', lineup: 'best' }, phases: [] },
        { from: 'leo', to: 'llo', phases: [{ type: 'stay', node: 'llo', duration_d: 0, ops: [{ op: 'refuel' }] }] },
      ],
    };
    const v = serviceVoyage(svc, svc.trains[1]);
    expect(v.id).toBe('lunar-jupiter/t2');
    expect(v.repeatable).toBe(true);
    const r = walk(g, new L0Model(g.world), v, 'hardware');
    expect(r.problems.map(p => p.message).join()).not.toMatch(/no lineup|lined up|runs between/);
    expect(r.rows.filter(x => x.pass).length).toBe(2);
    // The later run works its own lineups out, on later windows.
    const c = checkPlan(g, new L0Model(g.world), v);
    const firstPass = (rows: typeof r.rows) => rows.find(x => x.pass)!.day;
    expect(c.later).toBeDefined();
    expect(c.later!.hardware.rows.some(x => x.pass)).toBe(true);
    expect(firstPass(c.later!.hardware.rows)).toBeGreaterThanOrEqual(0);
    // Dates have no place in a service.
    expect(datedLeg({ from: 'leo', to: 'mars_orbit', depart_d: 10, tof_d: 200 })).toMatch(/fixed dates/);
    expect(datedLeg({ from: 'llo', to: 'leo', pass: { kind: 'fall', burn_d: 10, tof_d: 900 } })).toMatch(/fixed lineup/);
    const bad = { ...svc, legs: svc.legs.map((l, i) => (i === 1 ? { ...l, depart_d: 300, tof_d: 900 } : l)) };
    const issues = validate({ ...g, plans: { ...g.plans, services: [bad] } });
    expect(issues.some(i => i.level === 'error' && /can't be tied to dates/.test(i.message))).toBe(true);
    expect(validate({ ...g, plans: { ...g.plans, services: [svc] } }).filter(i => i.level === 'error' && i.where.startsWith('plans.services'))).toEqual([]);
  }, 60000);
});
