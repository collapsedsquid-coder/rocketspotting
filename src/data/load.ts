import type { Catalog, Game, Plans, Snapshot, World } from './schema';
import { SCHEMA_VERSION } from './schema';

// A save can be one bundle file or the four files separately.
// A mod is just some of the files: loading it replaces those parts of the game.

export interface SaveBundle {
  file: 'save';
  schema_version: string;
  catalog: Catalog;
  world: World;
  plans: Plans;
  snapshot: Snapshot;
}

type AnyFile = Catalog | World | Plans | Snapshot | SaveBundle;

export class LoadError extends Error {}

export function parseFile(text: string, name = 'file'): AnyFile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new LoadError(`${name}: not valid JSON (${(e as Error).message})`);
  }
  const f = data as { file?: string; schema_version?: string };
  if (!f || typeof f !== 'object' || !f.file) throw new LoadError(`${name}: missing "file" field`);
  if (!['catalog', 'world', 'plans', 'snapshot', 'save'].includes(f.file))
    throw new LoadError(`${name}: unknown file kind "${f.file}"`);
  if (f.schema_version !== SCHEMA_VERSION)
    throw new LoadError(`${name}: schema_version "${f.schema_version}" is not supported (this app reads ${SCHEMA_VERSION})`);
  return data as AnyFile;
}

/** Apply loaded files on top of an existing game (or build a game from scratch). */
export function applyFiles(files: AnyFile[], base?: Partial<Game>): Partial<Game> {
  const game: Partial<Game> = { ...base };
  for (const f of files) {
    if (f.file === 'save') {
      game.catalog = f.catalog;
      game.world = f.world;
      game.plans = f.plans;
      game.snapshot = f.snapshot;
    } else if (f.file === 'catalog') game.catalog = f;
    else if (f.file === 'world') game.world = f;
    else if (f.file === 'plans') game.plans = f;
    else if (f.file === 'snapshot') game.snapshot = f;
  }
  return game;
}

export function isComplete(g: Partial<Game>): g is Game {
  return !!(g.catalog && g.world && g.plans && g.snapshot);
}

export function loadGame(texts: { name: string; text: string }[], base?: Partial<Game>): Partial<Game> {
  return applyFiles(texts.map(t => parseFile(t.text, t.name)), base);
}

export function toBundle(g: Game): SaveBundle {
  return { file: 'save', schema_version: SCHEMA_VERSION, catalog: g.catalog, world: g.world, plans: g.plans, snapshot: g.snapshot };
}
