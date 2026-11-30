import { createContext, useContext } from 'react';
import type { Game } from '../data/schema';

/** The game as the screens see it (with any hypotheticals applied), for components deep in a view. */
export const GameCtx = createContext<Game | null>(null);

export function useGame(): Game {
  const g = useContext(GameCtx);
  if (!g) throw new Error('useGame outside GameCtx');
  return g;
}
