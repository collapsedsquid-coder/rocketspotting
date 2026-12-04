import { describe, expect, it } from 'vitest';
import { checkPlan } from '../src/planner/walk';
import { L0Model } from '../src/model/l0';
import { structureProblems } from '../src/data/voyage';
import { validate } from '../src/data/validate';
import { fmtMass as fmtMassNb } from '../src/format';
import { fromToday as fromTodayNb } from '../src/ui/time';
const sp = (s: string) => s.replace(/\u00a0/g, ' ');
const fromToday = (d: number, n: number) => sp(fromTodayNb(d, n));
import { jupiterProbe } from '../src/demo';
import { starter } from './helpers';

const fmtMass = (t: number) => fmtMassNb(t).replace(/\u00a0/g, ' ');

describe('small movers and one-way flybys', () => {
  it('formats masses below a tonne in kilograms', () => {
    expect(fmtMass(278.04)).toBe('278 t');
    expect(fmtMass(1)).toBe('1 t');
    expect(fmtMass(0.842)).toBe('842 kg');
    expect(fmtMass(0.0123)).toBe('12 kg');
    expect(fmtMass(0.0042)).toBe('4.2 kg');
    expect(fmtMass(0)).toBe('0 t');
  });

  it('shows time from today in days up to two years, then in years', () => {
    expect(fromToday(120, 0)).toBe('in 120 d');
    expect(fromToday(730, 0)).toBe('in 730 d');
    expect(fromToday(1117, 0)).toBe('in 3.1 y');
    expect(fromToday(0, 2338)).toBe('6.4 y ago');
  });

  it('the Plumbatae probe reaches low Jupiter orbit with under a tonne at departure', () => {
    const g = starter();
    expect(validate(g).filter(i => i.level === 'error')).toEqual([]);
    const r = checkPlan(g, new L0Model(g.world), jupiterProbe('orbit'));
    expect(r.status).toBe('ok');
    expect(r.activatable).toBe(true);
    const dep = r.stock.rows.find(x => x.kind === 'departure')!;
    expect(dep.massAfter + dep.propUsed).toBeLessThan(1);
    expect(r.stock.rows.at(-1)!.kind).toBe('stay');
    expect(r.stock.rows.at(-1)!.propLeft.hydrolox).toBeGreaterThan(0);
  });

  it('the flyby variant ends the voyage with no arrival burn and no closing stay', () => {
    const g = starter();
    const v = jupiterProbe('flyby');
    expect(structureProblems(g.world, v)).toEqual([]);
    const r = checkPlan(g, new L0Model(g.world), v);
    expect(r.status).toBe('ok');
    expect(r.stock.rows.some(x => x.kind === 'arrival')).toBe(false);
    expect(r.stock.rows.at(-1)!.kind).toBe('escape');
    expect(r.stock.rows.at(-1)!.label).toBe('escape past Jupiter');
    const dep = r.stock.rows.find(x => x.kind === 'departure')!;
    expect(dep.massAfter + dep.propUsed).toBeLessThan(1);
  });

  it('a flyby is one-way: no repeating, no stay after it, and only as the last leg', () => {
    const g = starter();
    const loop = { ...jupiterProbe('flyby'), repeatable: true };
    expect(structureProblems(g.world, loop).some(m => m.includes('one-way'))).toBe(true);
    const staying = jupiterProbe('flyby');
    staying.legs[0].phases!.push({ type: 'stay', node: 'jupiter_perijove_capture', duration_d: 0 });
    expect(structureProblems(g.world, staying).some(m => m.includes("can't have a stay after it"))).toBe(true);
    const middle = jupiterProbe('flyby');
    middle.legs.push({ edge: 'leo-llo', variant: 'direct', phases: [{ type: 'stay', node: 'llo', duration_d: 0 }] });
    expect(structureProblems(g.world, middle).some(m => m.includes('can only end a voyage'))).toBe(true);
  });
});
