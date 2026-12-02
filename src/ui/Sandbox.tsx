import { useMemo } from 'react';
import type { Id } from '../data/schema';
import { useGame } from './game';
import { L0Model } from '../model/l0';
import { legCosts, livePlanner, tripPhases } from '../planner/course';
import { CourseMap } from './CourseMap';

/**
 * A scratch page for trying out pictures the planner can't produce yet (#/sandbox). For now: flybys
 * on the course map. Callisto, then back and forth between LEO and the Moon, a few of the Moon trips
 * flybys and two of them Luna L2, then on to Iapetus. A flyby's legs cost nothing here: nothing plans
 * one yet, so the numbers are only for the rest of the course.
 */
export function Sandbox() {
  const g = useGame();
  const w = g.world;
  const { course, flybys } = useMemo(() => {
    const course: Id[] = ['callisto_orbit', 'leo'];
    const flybys: number[] = [];
    const moon = ['llo', 'fly', 'luna_l2', 'llo', 'fly', 'llo', 'luna_l2', 'fly'];
    for (const m of moon) {
      if (m === 'fly') flybys.push(course.length);
      course.push(m === 'fly' ? 'llo' : m, 'leo');
    }
    course.push('iapetus_orbit');
    return { course, flybys };
  }, []);
  const costs = useMemo(() => {
    const phases = tripPhases(g.catalog, w, course, g.snapshot.now_d, livePlanner(w, new L0Model(w), g.catalog, undefined), undefined);
    const c = legCosts(phases, course.length - 1);
    for (const i of flybys) { c[i - 1] = { dvKms: 0 }; c[i] = { dvKms: 0 }; }
    return c;
  }, [g.catalog, w, course, flybys, g.snapshot.now_d]);
  return <section className="sandbox">
    <h2>Sandbox: flybys on the course map</h2>
    <p className="muted">A made-up course: Low Callisto orbit, then LEO and the Moon back and forth (stops {flybys.map(i => i + 1).join(', ')} are flybys of the Moon, with no cost), then Iapetus orbit. Nothing plans a flyby yet.</p>
    <CourseMap world={w} course={course} costs={costs} flybys={flybys} />
  </section>;
}
