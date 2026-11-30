import { describe, expect, it } from 'vitest';
import { checkPlan, walk } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { structureProblems } from '../src/data/voyage';
import { starter } from './helpers';
import { iceHauler, moonRun } from '../src/demo';

describe('setup: done once, before the first run', () => {
  it('takes only stays and locals, joined end to end, ending at the opening stay', () => {
    const g = starter();
    const v = iceHauler();
    expect(structureProblems(g.world, v)).toEqual([]);
    v.setup = { phases: [{ type: 'local', edge: 'leo-jupiter_capture', variant: 'hohmann' }] };
    expect(structureProblems(g.world, v).join()).toContain('not a local edge');
    v.setup = { phases: [{ type: 'stay', node: 'leo', duration_d: 1 }, { type: 'local', edge: 'leo-llo', variant: 'direct' }] };
    expect(structureProblems(g.world, v).join()).toContain('the setup ends at llo, but the voyage opens at luna_surface');
  });

  it('runs on the first run only; later runs start as the previous run leaves the train', () => {
    const g = starter();
    const v = iceHauler();
    const first = walk(g, new L0Model(g.world), v, 'hardware');
    expect(first.startFrom).toBe('empty');
    expect(first.rows.filter(r => r.setup).map(r => r.label)).toEqual(['setup stay leo', 'leo → llo', 'llo → luna_surface']);
    expect(first.rows.find(r => !r.setup)!.label).toBe('stay luna_surface');
    const later = walk(g, new L0Model(g.world), v, 'hardware', 'later');
    expect(later.startFrom).toBe('previous run');
    expect(later.rows.some(r => r.setup)).toBe(false);
  });

  it('a refuel done only at setup gets the first run going but not the later ones', () => {
    const g = starter();
    const v = moonRun(['tender_lh2_60', 'tender_lh2_60', 'bulk_100'], 'moon_setup');
    v.legs[0].phases![0] = { type: 'stay', node: 'leo', duration_d: 2, ops: [{ op: 'load', car: 2, cargo: 'metals', qty: 100 }] };
    v.setup = { phases: [{ type: 'stay', node: 'leo', duration_d: 1, ops: [{ op: 'refuel' }] }] };
    const r = checkPlan(g, new L0Model(g.world), v);
    expect(r.hardware.problems).toEqual([]); // the first run flies
    expect(r.later).toBeDefined();
    expect(r.hardwareProblems.length).toBeGreaterThan(0);
    expect(r.hardwareProblems.every(p => p.startsWith('later runs: '))).toBe(true);
  });
});
