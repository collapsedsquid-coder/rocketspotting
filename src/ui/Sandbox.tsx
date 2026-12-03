import { useMemo } from 'react';
import type { Id, World } from '../data/schema';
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
  // The starter has no Luna L3: add one here, just for the picture.
  const w: World = useMemo(() => g.world.nodes.some(n => n.id === 'luna_l3') ? g.world
    : { ...g.world, nodes: [...g.world.nodes, { id: 'luna_l3', name: 'Luna L3', body: 'luna', kind: 'lpoint' } as World['nodes'][number]] }, [g.world]);
  const { course, flybys } = useMemo(() => {
    const course: Id[] = ['callisto_orbit', 'leo'];
    const flybys: number[] = [];
    const moon = ['llo', 'luna_l1', 'fly', 'luna_l2', 'luna_l4', 'luna_l5', 'luna_l3', 'llo', 'fly'];
    for (const m of moon) {
      if (m === 'fly') flybys.push(course.length);
      course.push(m === 'fly' ? 'llo' : m, 'leo');
    }
    course.push('iapetus_orbit');
    return { course, flybys };
  }, []);
  const costs = useMemo(() => {
    // Each leg costed on its own (a leg nothing can plan just costs nothing); flybys and L3 cost nothing.
    const plan = livePlanner(g.world, new L0Model(g.world), g.catalog, undefined);
    const c = course.slice(1).map((to, i) => legCosts(tripPhases(g.catalog, g.world, [course[i], to], g.snapshot.now_d, plan, undefined), 1)[0]);
    for (const i of flybys) { c[i - 1] = { dvKms: 0 }; c[i] = { dvKms: 0 }; }
    course.forEach((id, i) => { if (id === 'luna_l3') { c[i - 1] = { dvKms: 0 }; c[i] = { dvKms: 0 }; } });
    return c;
  }, [g.catalog, w, course, flybys, g.snapshot.now_d]);
  // Runs round the Moon between two stays in LEO: the worst case for direction (up to L1, round to L2,
  // back to LLO), a run with a landing, and one long enough to need several pages.
  const moonRuns: { title: string; course: Id[] }[] = [
    { title: 'LLO, L1, L2, LLO', course: ['leo', 'llo', 'luna_l1', 'luna_l2', 'llo', 'leo'] },
    { title: 'LLO, L2, L1, LLO, surface, LLO', course: ['leo', 'llo', 'luna_l2', 'luna_l1', 'llo', 'luna_surface', 'llo', 'leo'] },
    { title: 'A long run: L2, L1 and L2 again, a landing, L2 again', course: ['leo', 'llo', 'luna_l2', 'llo', 'luna_l1', 'luna_l2', 'luna_l1', 'llo', 'luna_surface', 'llo', 'luna_l2', 'llo', 'leo'] },
  ];
  const moonCosts = useMemo(() => {
    const plan = livePlanner(g.world, new L0Model(g.world), g.catalog, undefined);
    return moonRuns.map(r => legCosts(tripPhases(g.catalog, g.world, r.course, g.snapshot.now_d, plan, undefined), r.course.length - 1));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g.catalog, g.world, g.snapshot.now_d]);
  return <section className="sandbox">
    <h2>Sandbox: flybys and Lagrange points on the course map</h2>
    <p className="muted">A made-up course: Low Callisto orbit, then LEO and the Moon back and forth (stops {flybys.map(i => i + 1).join(', ')} are flybys of the Moon; one trip to each of its Lagrange points, L3 made up for the picture; flybys and L3 cost nothing), then Iapetus orbit. Nothing plans a flyby yet.</p>
    <CourseMap world={w} course={course} costs={costs} flybys={flybys} />
    <h3>Inside the Moon's space</h3>
    <p className="muted">Runs round the Moon between two stays in LEO: click Luna in the Earth view to see its orbits and L1 and L2.</p>
    {moonRuns.map((r, i) => <div key={i}><h4>{r.title}</h4><CourseMap world={w} course={r.course} costs={moonCosts[i]} /></div>)}
  </section>;
}
