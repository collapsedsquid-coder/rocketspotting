import { describe, expect, it } from 'vitest';
import { checkPlan, walk } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { structureProblems } from '../src/data/voyage';
import { starter } from './helpers';
import { iceHauler, moonRun } from '../src/demo';

describe('setup: done once, before the first run', () => {
  it('starts and ends with a stay, takes only stays and locals, and ends where the first leg leaves', () => {
    const g = starter();
    const v = iceHauler();
    expect(structureProblems(g.world, v)).toEqual([]);
    v.setup = { phases: [{ type: 'local', edge: 'leo-jupiter_capture', variant: 'hohmann' }] };
    const p = structureProblems(g.world, v).join();
    expect(p).toContain('the setup must start with a stay');
    expect(p).toContain('not a local edge');
    v.setup = { phases: [{ type: 'stay', node: 'leo', duration_d: 1 }, { type: 'local', edge: 'leo-llo', variant: 'direct' }] };
    expect(structureProblems(g.world, v).join()).toContain('the setup must end with a stay at luna_surface');
    v.setup = { phases: [{ type: 'stay', node: 'leo', duration_d: 1 }] };
    expect(structureProblems(g.world, v).join()).toContain('the setup ends at leo, but the first leg leaves from luna_surface');
  });

  it("the first leg can't have its own stay before leaving: that's the setup's last stay", () => {
    const g = starter();
    const v = iceHauler();
    v.legs[0].phases = [{ type: 'stay', node: 'luna_surface', duration_d: 1 }];
    expect(structureProblems(g.world, v).join()).toContain("leg 1 has a stay at luna_surface before it leaves");
  });

  it('the first run does the setup, its last stay the prep; later runs start from the closing stay', () => {
    const g = starter();
    const v = iceHauler();
    const first = walk(g, new L0Model(g.world), v, 'hardware');
    expect(first.startFrom).toBe('empty');
    expect(first.rows.filter(r => r.setup).map(r => r.label)).toEqual(['setup stay leo', 'leo → llo', 'llo → luna_surface', 'stay luna_surface']);
    expect(first.rows.filter(r => r.prep).map(r => r.label)).toEqual(['stay luna_surface']);
    expect(first.rows.at(-1)!.label).toBe('stay luna_surface'); // the closing stay, run in full
    const later = walk(g, new L0Model(g.world), v, 'hardware', 'later');
    expect(later.startFrom).toBe('previous run');
    expect(later.rows.some(r => r.setup)).toBe(false);
    expect(later.rows[0].prep).toBe(true);
    expect(later.rows[0].notes.join().replace(/\u00a0/g, ' ')).toContain('unload 100 t water'); // the closing stay, as this run's prep
    expect(later.rows.at(-1)!.marker).toBe(true);
  });

  it('a refuel done only at setup gets the first run going but not the later ones', () => {
    const g = starter();
    const v = moonRun(['tender_lh2_60', 'tender_lh2_60', 'bulk_100'], 'moon_setup');
    const close = v.legs[1].phases!.at(-1)!;
    if (close.type === 'stay') close.ops = [{ op: 'load', car: 2, cargo: 'metals', qty: 100 }]; // no refuel at the closing stay
    const r = checkPlan(g, new L0Model(g.world), v);
    expect(r.hardware.problems).toEqual([]); // the first run flies
    expect(r.later).toBeDefined();
    expect(r.hardwareProblems.length).toBeGreaterThan(0);
    expect(r.hardwareProblems.every(p => p.startsWith('later runs: '))).toBe(true);
  });
});
