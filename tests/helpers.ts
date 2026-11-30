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
