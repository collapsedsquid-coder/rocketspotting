import { useMemo } from 'react';
import type { Id, World } from '../data/schema';
import { useGame } from './game';
import { L0Model } from '../model/l0';
import { legCosts, livePlanner } from '../planner/course';
import { walkCourse } from '../planner/courseWalk';
import { CourseMap, tractionSpirals } from './CourseMap';
import { PHYS, orbitRadiusKm } from '../model/l1';
import { stretchedSpiral } from '../model/spiral';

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
    const m = new L0Model(w), plan = livePlanner(w, m, g.catalog, undefined), gw = { ...g, world: w };
    const c = course.slice(1).map((to, i) => legCosts(walkCourse(gw, m, [course[i], to], plan, undefined).result.rows, 1, false)[0]);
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
    const m = new L0Model(g.world), plan = livePlanner(g.world, m, g.catalog, undefined);
    return moonRuns.map(r => legCosts(walkCourse(g, m, r.course, plan, undefined).result.rows, r.course.length - 1, false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g.catalog, g.world, g.snapshot.now_d]);
  // Surrogates on the map: a moon tour into Ganymede orbit, and Titan's atmosphere doing the braking,
  // on the way to Iapetus or into low Titan orbit. The arrival numbers are the surrogates' (median at
  // v∞ 5.5, a two-year budget, for the tour; the Titan formulas for aerocapture), not planned.
  const surrogates: { title: string; note: string; course: Id[]; tours?: { stop: number; dir: 'in' | 'out'; note?: string }[]; aero?: number[]; arrive?: number[]; after?: number[] }[] = [
    { title: 'LEO to Ganymede orbit, with a moon tour', note: 'A squiggle on the line into Jupiter\'s space: a tour of its moons brings the ship down, about 22 months. The arrival burn is the tour\'s median, all the burns in it together.',
      course: ['leo', 'ganymede_orbit'], tours: [{ stop: 1, dir: 'in', note: 'moon tour · ~22 mo' }], arrive: [3.13] },
    { title: 'LEO to Iapetus orbit, aerocapture at Titan', note: 'The line dips through Titan\'s atmosphere, which does the braking, and climbs on to Iapetus: the number on the climb is the burn left (raising the low point and matching Iapetus).',
      course: ['leo', 'titan_orbit', 'iapetus_orbit'], aero: [1], arrive: [0], after: [0.69] },
    { title: 'LEO to low Titan orbit, aerocapture', note: 'Captured by Titan\'s atmosphere into its own orbit: in Saturn\'s space Titan wears its atmosphere; zoom in to see the dip into low orbit. The number is the burn left, 0.13 km/s.',
      course: ['leo', 'titan_orbit'], aero: [1], arrive: [0.13] },
    { title: 'Low Uranus orbit and Titania, back and forth, with aerocaptures', note: 'A planet\'s atmosphere is its lowest orbit, a thin band just outside it: a trip down from Titania by aerocapture touches it, as an orbit\'s low point, and climbs back out to low Uranus orbit, each pass its own step round, like any other stop. Stops 5 and 10 are aerocaptures. No numbers: nothing works these out yet.',
      course: ['uranus_orbit', 'titania_orbit', 'uranus_orbit', 'titania_orbit', 'uranus_orbit', 'uranus_orbit', 'titania_orbit', 'uranus_orbit', 'titania_orbit', 'uranus_orbit', 'uranus_orbit'], aero: [4, 9] },
    { title: 'LEO to Titania orbit, aerocapture at Uranus', note: 'Coming in from outside: the line touches Uranus\'s atmosphere and climbs out to Titania.',
      course: ['leo', 'uranus_orbit', 'titania_orbit'], aero: [1] },
    { title: 'Callisto orbit to LEO, partial aerocapture at Earth', note: 'Home from Jupiter: a partial aerocapture (shedding about 3 km/s, into a long elliptical orbit) touches Earth\'s atmosphere, and the ship works its way down to LEO from there. No numbers yet.',
      course: ['callisto_orbit', 'leo', 'leo'], aero: [1] },
    { title: 'Callisto orbit to the Moon, partial aerocapture at Earth', note: 'The same capture, its high point out at the Moon: it climbs on to low lunar orbit. No numbers yet.',
      course: ['callisto_orbit', 'leo', 'llo'], aero: [1] },
  ];
  const surCosts = useMemo(() => {
    const m = new L0Model(g.world), plan = livePlanner(g.world, m, g.catalog, undefined);
    return surrogates.map(r => {
      if (!r.arrive) return undefined;
      const first = legCosts(walkCourse(g, m, r.course.slice(0, 2), plan, undefined).result.rows, 1, false)[0];
      const dep = first.departureKms ?? 0;
      return [{ ...first, arrivalKms: r.arrive[0], arrivalPropT: undefined, dvKms: dep + r.arrive[0] }, ...(r.after ?? []).map(dv => ({ dvKms: dv }))];
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g.catalog, g.world, g.snapshot.now_d]);
  // Traction-drive spirals in Jupiter's space. A tour then a spiral to Europa: the tour assumed to end on
  // an orbit from Ganymede's distance down to Europa's, the spiral (the stretched-orbit surrogate)
  // lowering its far point to Europa's orbit. And Europa to Callisto and back, circle to circle
  // (the game's circular-orbit sum), to show an outward and an inward spiral on one map.
  const spiralRuns = useMemo(() => {
    const r = (id: string) => orbitRadiusKm(g.world.bodies.find(b => b.id === id)!)!, mu = PHYS.jupiter.mu, vc = (x: number) => Math.sqrt(mu / x);
    const toEuropa = stretchedSpiral(mu, r('europa'), r('ganymede'), 'inward').dvKms, circ = Math.abs(vc(r('europa')) - vc(r('callisto')));
    return [
      { title: 'LEO to Europa orbit: a moon tour, then a spiral', note: `The tour (the squiggle) brings the ship down to an orbit reaching from Ganymede's distance to Europa's; the traction drive spirals in from there (blue: inward; every spiral turns counterclockwise, with the course), ${toEuropa.toFixed(2)} km/s by the stretched-orbit surrogate. The spiral starts outside the outermost orbit shown, where the line in ends.`,
        course: ['leo', 'europa_orbit'], tours: [{ stop: 1, dir: 'in' as const, note: 'moon tour' }], spirals: [{ stop: 1, dir: 'in' as const, dv: toEuropa }] },
      { title: 'Europa to Callisto and back, by spiral', note: `Out to Callisto (sky blue: outward) and back in (blue), both turning counterclockwise with the course, so the two are mirror images,, ${circ.toFixed(2)} km/s each way round Jupiter, circle to circle.`,
        course: ['europa_orbit', 'callisto_orbit', 'europa_orbit'], spirals: [{ stop: 1, dir: 'out' as const, dv: circ }, { stop: 2, dir: 'in' as const, dv: circ }] },
      { title: 'LEO to Iapetus orbit: Titan-aided capture, then a spiral', note: 'The leg optimizer\'s picture: aerocapture in Titan\'s atmosphere onto a transfer orbit, then the traction drive spirals out to Iapetus\'s orbit and down into low orbit round it.',
        course: ['leo', 'titan_orbit', 'iapetus_orbit'], spirals: [{ stop: 2, dir: 'out' as const, dv: 1.4 }], aero: [1] },
    ];
  }, [g.world]);
  // An Isambard on its plasma drive, every leg worked out live: the spirals the Planner draws.
  const isambardRuns = useMemo(() => {
    const plan = livePlanner(g.world, new L0Model(g.world), g.catalog, { mover: 'isambard', cars: [] });
    const run = (title: string, note: string, course: string[], laps?: number) => {
      const legs = course.slice(1).map((to, i) => { const l = plan(course[i], to, g.snapshot.now_d); return laps !== undefined && l.kind === 'interplanetary' ? { ...l, burnLaps: laps } : l; });
      return { title, note, course, costs: legs.map(l => ({ dvKms: l.dvKms })), spirals: legs.flatMap((l, i) => tractionSpirals(g.world, l, i, i + 1)) };
    };
    return [
      run('An empty Isambard, LEO to low Callisto orbit', 'Between the planets the crossing is a Hohmann flown with long burns (its burns take a tenth of a lap): the arc in a spiral\'s colour, with a coil where it spirals out of Earth\'s space and into Jupiter\'s. Zoom in to see each spiral.', ['leo', 'callisto_orbit']),
      run('The same, slow enough to take laps', 'A drive so weak its burns run more than a lap (here set to two): the crossing winds round the Sun.', ['leo', 'mars_orbit'], 2),
      run('An Isambard\'s type mission: LEO to low lunar orbit and back', 'Inside Earth\'s space: out to the Moon by spiral (sky blue), back in (blue).', ['leo', 'llo', 'leo']),
    ];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g.world, g.catalog]);
  const spiralCosts = useMemo(() => spiralRuns.map(r => r.course.slice(1).map(() => ({ dvKms: 0 }))), [spiralRuns]);
  return <section className="sandbox">
    <h2>Sandbox: traction-drive spirals on the course map</h2>
    {spiralRuns.map((r, i) => <div key={'p' + i}><h4>{r.title}</h4><p className="muted">{r.note}</p>
      <CourseMap world={g.world} course={r.course} costs={spiralCosts[i]} tours={'tours' in r ? r.tours : undefined} spirals={r.spirals} aero={'aero' in r ? r.aero : undefined} /></div>)}
    {isambardRuns.map((r, i) => <div key={'pe' + i}><h4>{r.title}</h4><p className="muted">{r.note}</p>
      <CourseMap world={g.world} course={r.course} costs={r.costs} spirals={r.spirals} /></div>)}
    <h2>Sandbox: surrogates on the course map</h2>
    {surrogates.map((r, i) => <div key={'s' + i}><h4>{r.title}</h4><p className="muted">{r.note}</p>
      <CourseMap world={g.world} course={r.course} costs={surCosts[i]} tours={r.tours} aero={r.aero} /></div>)}
    <h2>Sandbox: flybys and Lagrange points on the course map</h2>
    <p className="muted">A made-up course: Low Callisto orbit, then LEO and the Moon back and forth (stops {flybys.map(i => i + 1).join(', ')} are flybys of the Moon; one trip to each of its Lagrange points, L3 made up for the picture; flybys and L3 cost nothing), then Iapetus orbit. Nothing plans a flyby yet.</p>
    <CourseMap world={w} course={course} costs={costs} flybys={flybys} />
    <h3>Inside the Moon's space</h3>
    <p className="muted">Runs round the Moon between two stays in LEO: click Luna in the Earth view to see its orbits and L1 and L2.</p>
    {moonRuns.map((r, i) => <div key={i}><h4>{r.title}</h4><CourseMap world={w} course={r.course} costs={moonCosts[i]} /></div>)}
  </section>;
}
