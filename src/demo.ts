import type { Game, Voyage } from './data/schema';

// Example voyages from the rulebook, used by the app's demo list and by the tests.

export const voyage = (v: Partial<Voyage> & Pick<Voyage, 'id' | 'movers' | 'consist' | 'legs'>): Voyage => ({ status: 'draft', ...v });

/** Rulebook worked example: Liburna LEO → LLO → LEO at 4.0 km/s each way, 100 t of metals dropped at LLO. */
export const moonRun = (consist: string[], id = 'moon_run'): Voyage => voyage({
  id,
  movers: ['liburna'],
  consist,
  start: { node: 'leo', day: 0, contents: { [consist.length - 1]: { metals: 100 } } },
  legs: [
    { edge: 'leo-llo', variant: 'direct' },
    { edge: 'llo-leo', variant: 'direct', phases: [{ type: 'stay', node: 'llo', duration_d: 2, ops: [{ op: 'unload', car: consist.length - 1, cargo: 'metals', qty: 'all' }] }] },
  ],
});

/** Deuterium for the Europa request: Iapetus → Venus or Earth → Callisto, aerocapturing at the middle stop. */
export const deuteriumRun = (via: 'venus' | 'earth'): Voyage => {
  const first = via === 'venus' ? 'iapetus_orbit-venus_orbit' : 'iapetus_orbit-leo';
  const second = via === 'venus' ? 'venus_orbit-callisto_l2' : 'leo-callisto_l2';
  const mid = via === 'venus' ? 'venus_orbit' : 'leo';
  return voyage({
    id: `deuterium_via_${via}`,
    movers: ['liburna'],
    consist: ['cryo_tank_40', 'aeroshell', 'tender_lh2_225'],
    start: { node: 'iapetus_orbit', day: 0, contents: { 0: { deuterium: 5 }, 2: { lh2: via === 'earth' ? 10 : 0 } } },
    legs: [
      { edge: first, variant: 'hohmann' },
      { edge: second, variant: 'hohmann', phases: [{ type: 'stay', node: mid, duration_d: 10, ops: [{ op: 'decouple', car: 1 }, { op: 'refuel' }] }, { type: 'transfer' }] },
    ],
  });
};

export const demoVoyages = (): Voyage[] => [
  moonRun(['tender_lh2_60', 'bulk_100'], 'moon_run_one_tender'),
  moonRun(['tender_lh2_60', 'tender_lh2_60', 'bulk_100'], 'moon_run_two_tenders'),
  deuteriumRun('venus'),
  deuteriumRun('earth'),
];

/** Adds hypothetical LH2 dumps at Iapetus and Venus orbit, as in the deuterium voyage overviews. */
export function withHypotheticalDumps(g: Game): Game {
  const out = structuredClone(g);
  for (const node of ['iapetus_orbit', 'venus_orbit']) {
    if (out.world.structures.some(s => s.id === `${node}_dump`)) continue;
    out.world.structures.push({ id: `${node}_dump`, type: 'orbital_depot_small', node, hypothetical: true, note: 'fuel dump (hypothetical)' });
    out.snapshot.stocks[node] = { ...(out.snapshot.stocks[node] ?? {}), lh2: 1000 };
  }
  return out;
}
