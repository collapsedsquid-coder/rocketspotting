import { describe, expect, it } from 'vitest';
import { starter } from './helpers';
import { groupView, nextStops, nodesIn, trail, viewOf } from '../src/schematic';

describe('the schematic map', () => {
  const w = starter().world;
  it('nests system, group and body, skipping a group of one body', () => {
    expect(groupView(w, 'earth')).toEqual({ level: 'group', group: 'earth' });
    expect(groupView(w, 'venus')).toEqual({ level: 'body', body: 'venus' });
    expect(trail(w, viewOf(w, 'callisto_l2')).map(c => c.label)).toEqual(['Solar system', 'Jupiter system', 'Callisto']);
    expect(trail(w, viewOf(w, 'venus_orbit')).map(c => c.label)).toEqual(['Solar system', 'Venus']);
    expect(nodesIn(w, { level: 'group', group: 'earth' }).map(n => n.id)).toContain('llo');
  });
  it('knows where one leg goes', () => {
    expect([...nextStops(w, 'llo')].sort()).toEqual(['earth_lunar_fall', 'leo', 'luna_l2', 'luna_surface']);
    expect(nextStops(w, undefined).size).toBe(0);
  });
});
