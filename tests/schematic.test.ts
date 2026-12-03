import { describe, expect, it } from 'vitest';
import { starter } from './helpers';
import { courseOutline, visitZoom, groupView, nextStops, nodesIn, trail, viewOf } from '../src/schematic';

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
    expect([...nextStops(w, 'llo')].sort()).toEqual(['earth_lunar_fall', 'leo', 'luna_l1', 'luna_l2', 'luna_l4', 'luna_l5', 'luna_surface']);
    expect(nextStops(w, undefined).size).toBe(0);
  });
  it('outlines a course from its outermost level, a revisited body drawn again with the earlier one a ghost', () => {
    const a = courseOutline(w, ['callisto_orbit', 'llo', 'iapetus_orbit'])!;
    expect(a.centre).toBe('sun');
    expect(a.visits.map(v => v.body)).toEqual(['jupiter', 'earth', 'saturn']);
    expect(a.rings).toEqual(['earth', 'jupiter', 'saturn']);
    const b = courseOutline(w, ['callisto_orbit', 'llo', 'europa_orbit'])!;
    expect(b.visits.map(v => [v.body, v.ghost])).toEqual([['jupiter', true], ['earth', false], ['jupiter', false]]);
    const c = courseOutline(w, ['callisto_orbit', 'callisto_l2', 'europa_orbit'])!;
    expect(c.centre).toBe('jupiter');
    expect(c.visits.map(v => [v.body, v.stops.length])).toEqual([['callisto', 2], ['europa', 1]]);
    const d = courseOutline(w, ['leo', 'llo'])!;
    expect(d.centre).toBe('earth');
    expect(d.visits.map(v => v.atCentre)).toEqual([true, false]);
  });
  it('zooms into a visit: the centre\'s own orbits as inner rings, its moons outside, stops at a moon as one visit', () => {
    const z = visitZoom(w, 'earth', ['leo', 'llo', 'luna_l2', 'geo']);
    expect(z.visits.map(v => [v.key, v.stops.length])).toEqual([['leo', 1], ['luna', 2], ['geo', 1]]);
    expect(z.rings).toEqual(['leo', 'geo', 'luna']);
    const j = visitZoom(w, 'jupiter', ['callisto_orbit', 'europa_orbit', 'callisto_l2']);
    expect(j.visits.map(v => [v.key, v.ghost])).toEqual([['callisto', true], ['europa', false], ['callisto', false]]);
    expect(j.rings).toEqual(['europa', 'callisto']);
    expect(visitZoom(w, 'luna', ['luna_surface']).visits[0].atCentre).toBe(true);
  });
});
