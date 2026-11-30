import { describe, expect, it } from 'vitest';
import { walk } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { starter, voyage, withHypotheticalDumps } from './helpers';
import { moonRun, deuteriumRun } from '../src/demo';

describe('milestone 2: the L0 walk', () => {
  it('worked example with one tender comes up about 9.3 t short', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), moonRun(['tender_lh2_60', 'bulk_100']));
    expect(r.rows[0].massAfter + r.rows[0].propUsed).toBeCloseTo(278.0, 1);
    expect(r.rows[0].propUsed).toBeCloseTo(101.3, 1);
    expect(r.viable).toBe(false);
    const short = Number(r.problems.find(p => p.includes('short'))!.match(/short by ([\d.]+)/)![1]);
    expect(short).toBeGreaterThan(9.1);
    expect(short).toBeLessThan(9.4);
  });

  it('worked example with two tenders gets home with about 12 t', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), moonRun(['tender_lh2_60', 'tender_lh2_60', 'bulk_100']));
    expect(r.viable).toBe(true);
    expect(r.rows[0].propUsed).toBeCloseTo(125.0, 0);
    const last = r.rows[r.rows.length - 1];
    expect(last.propLeft.lh2).toBeCloseTo(12.0, 0);
  });

  it('deuterium via Venus burns about 331 t and is draft-only (hypothetical dump)', () => {
    const g = withHypotheticalDumps();
    const r = walk(g, new L0Model(g.world), deuteriumRun('venus'));
    expect(r.problems).toEqual([]);
    expect(r.totals.propUsed).toBeCloseTo(331.2, 0);
    expect(r.rows.find(x => x.kind === 'arrival')!.dvExt).toBeCloseTo(8.9, 5);
    expect(r.hypotheticals.length).toBeGreaterThan(0);
    expect(r.activatable).toBe(false);
  });

  it('deuterium via Earth burns about 320 t and refuels at a real depot', () => {
    const g = withHypotheticalDumps();
    const r = walk(g, new L0Model(g.world), deuteriumRun('earth'));
    expect(r.problems).toEqual([]);
    expect(r.totals.propUsed).toBeCloseTo(319.6, 0);
    expect(r.activatable).toBe(true);
  });

  it('waits for a launch window', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), voyage({ id: 'w', movers: ['liburna'], consist: [], start: { node: 'leo', day: 0 }, legs: [{ edge: 'leo-venus_orbit', variant: 'hohmann' }] }));
    expect(r.rows[0].day).toBe(156);
    expect(r.rows[0].waitD).toBe(156);
  });

  it('flags a high-thrust drive on a spiral', () => {
    const g = starter();
    const r = walk(g, new L0Model(g.world), voyage({ id: 's', movers: ['liburna'], consist: [], start: { node: 'leo', day: 0 }, legs: [{ edge: 'leo-llo', variant: 'spiral' }] }));
    expect(r.problems.some(p => p.includes('low-thrust'))).toBe(true);
  });
});
