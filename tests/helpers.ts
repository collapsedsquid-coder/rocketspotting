import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Game } from '../src/data/schema';
import { loadGame, isComplete } from '../src/data/load';
import { withHypotheticalDumps as addDumps } from '../src/demo';
export { voyage } from '../src/demo';

const dir = join(__dirname, '..', 'scenarios', 'starter');

export function starter(): Game {
  const texts = ['catalog', 'world', 'plans', 'snapshot'].map(n => ({ name: `${n}.json`, text: readFileSync(join(dir, `${n}.json`), 'utf8') }));
  const g = loadGame(texts);
  if (!isComplete(g)) throw new Error('starter incomplete');
  return structuredClone(g);
}

export const withHypotheticalDumps = () => addDumps(starter());

/** Change a mover's park orders: merged over its park, or a new park if it has none. */
export function setPark(g: Game, park: import('../src/data/schema').Park) {
  const i = g.plans.parks!.findIndex(p => p.mover === park.mover);
  if (i < 0) g.plans.parks!.push(park);
  else g.plans.parks![i] = { ...g.plans.parks![i], ...park, id: g.plans.parks![i].id };
}
