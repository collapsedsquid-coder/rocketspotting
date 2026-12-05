// The Planner's breakdown is the walk: the course becomes a draft voyage (courseToVoyage), and the
// same walk that checks a voyage in Voyages flies it. What differs between the two screens is a
// handful of flags, here, and how much of the result each screen shows.

import type { Game, Id, Voyage } from '../data/schema';
import type { PhysicsModel } from '../model/model';
import { courseToVoyage, type Consist, type LegRoute, type Orders, type PlanLeg } from './course';
import { walk, type WalkMode, type WalkResult } from './walk';

/**
 * How a course is walked. Each flag says where it may be set: the Planner can set all of them; a
 * voyage in Voyages is walked with the defaults, except the mode, which the Voyages screen also lets
 * the player pick.
 */
export interface WalkFlags {
  /**
   * 'hardware' (best case): every load and refuel gets what it asks for, as if every station had it
   * in stock; only the hardware can fail. 'stock': today's stock, and a burn short of fuel scrubs.
   * Planner and Voyages.
   */
  mode: WalkMode;
}

export const PLANNER_DEFAULTS: WalkFlags = { mode: 'hardware' };

export interface CourseWalk { voyage: Voyage; result: WalkResult }

/** A course, with its consist (or none: a pseudovoyage), walked as the draft voyage it would be sent to Voyages as. */
export function walkCourse(game: Game, model: PhysicsModel, course: Id[], plan: PlanLeg, consist: Consist | undefined, flags: WalkFlags = PLANNER_DEFAULTS, id: Id = 'planner-course', routes: Record<number, LegRoute> = {}, orders?: Orders, repeats = false): CourseWalk {
  const voyage = courseToVoyage(game.catalog, game.world, course, plan, game.snapshot.now_d, consist, id, routes, orders, repeats, repeats);
  return { voyage, result: walk(game, model, voyage, flags.mode) };
}
