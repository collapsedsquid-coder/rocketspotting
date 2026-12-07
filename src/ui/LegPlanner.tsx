import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { Id, Mode, ParkingOrders, Service, Voyage } from '../data/schema';
import { isTractionMode } from '../data/schema';
import { nodeName } from '../atlas';
import { SYSTEM, isPassId, nodeOfPick, passId, viewOf, type SchematicView } from '../schematic';
import { useGame } from './game';
import { Schematic } from './Schematic';
import { ConsistPicker } from './ConsistPicker';
import { applyOrder, consistStats, consistToSetup, courseToService, SETUP, courseToVoyage, cycleEstimate, emptyTrain, fixFuel, isPass, legCosts, livePlanner, nextHandle, ownFill, ownSpaces, roomFor, runOrders, trainConsist, type Consist, type DrivePlan, type Orders, type PassRoute, type StopOrder, type TrainState, ordersToOpsFrom, fullParking, movesWithCar, atOf } from '../planner/course';
import { loadRefusal, stationAt, stockHere } from '../data/stations';
import { crossingRule, ruleStats } from '../planner/services';
import { carTypeOf, craftType, type CarType } from '../data/schema';
import { fallLineups, fallMoon, fallOf, passPlanet, passTotal, type FallPass } from '../model/pass';
import { walkCourse, PLANNER_DEFAULTS, type WalkFlags } from '../planner/courseWalk';
import { cargoLabel, holdsCargo } from '../planner/walk';
import { CourseMap, tractionSpirals, type SpiralMark, type TourMark } from './CourseMap';
import { L0Model } from '../model/l0';
import { calendarDate, days, fromToday, type RealMode } from './time';
import { StatesView } from './StatesView';
import { Timeline } from './Timeline';
import { fmtMass } from '../format';
import { isLowThrust, type LegCost } from '../planner/course';
import { arrivalOptions, missing, needsText, type ArrivalOption } from '../planner/arrivals';
import { crossingOptions, rebalance, type CrossingOption } from '../planner/crossings';
import { departureOptions, type DepartureOption } from '../planner/departures';
import { liveLeg } from '../model/live';
import type { FlybyRoute } from '../planner/flybys';
import { windowStats, type WindowStats } from '../planner/windows';
import type { FlybyReply, FlybyRequest } from '../planner/flybyWorker';
import type { Problem, Row } from '../planner/walk';
import type { SimReport, Tally } from '../sim/run';

/** Where a flyby is drawn on the course map: a place of that planet's (or moon's). */
const FLYBY_NODE: Record<Id, Id> = { venus: 'venus_orbit', earth: 'leo', mars: 'mars_orbit', jupiter: 'jupiter_low_orbit', saturn: 'saturn_orbit', luna: 'llo' };
/** Everything a route passes, in order: a moon on the way out, the planets, a moon on the way in. */
const passesOf = (r: FlybyRoute) => [...(r.moonOut ? [r.moonOut] : []), ...r.via, ...(r.moonIn ? [r.moonIn] : [])];

/** A leg the leg optimizer replaced (a flyby route, or an arrival in pieces) and the leg's ends, so a changed course drops it. */
type Pieces = { crossing?: CrossingOption; arrival?: ArrivalOption; departure?: DepartureOption; drive?: DrivePlan };
type Routed = (FlybyRoute | Pieces | PassRoute) & { from: Id; to: Id };
const flybyOf = (r: Routed | undefined): FlybyRoute | undefined => r && 'via' in r ? r : undefined;
/** A route that isn't flybys: its crossing on fixed dates, its arrival in pieces (either or both). */
/** How much propellant a run of rows is short by, from the walk's notes ("short by 12 t of LH2"). */
const shortOf = (rows: Row[]) => rows.reduce((a, r) => a + r.notes.reduce((b, n) => { const m = /short by ([\d.,]+)\s?(kg|t)\b/.exec(n.replace(/\u00a0/g, ' ')); return b + (m ? Number(m[1].replace(/,/g, '')) / (m[2] === 'kg' ? 1000 : 1) : 0); }, 0), 0);
/** The propellant an option burns; where it runs short, all it had, and how much more it would need. */
const propCell = (prop: number, short: boolean, by: number) => short
  ? <span title="It burns all it has and still runs short: the shortfall is what it would need on top">{fmtMass(prop)} <span className="bad">+{fmtMass(by)} short</span></span>
  : fmtMass(prop);
const piecesOf = (r: Routed | undefined): Pieces | undefined => r && !('via' in r) && !('pass' in r) ? r as Pieces : undefined;
/** A search for one leg: which leg (by its ends), how far it has got, what it found. */
interface Search { leg: number; from: Id; to: Id; id: number; total: number; tried: number; done: boolean; found: FlybyRoute[] }

/**
 * Each part of a leg flown with flybys, as the course map wants them: the burn leaving on the first
 * part, each flyby's burn on the part after it, the burn arriving on the last. Propellant from the
 * walk's rows when there are some for it.
 */
function routeParts(r: FlybyRoute, rows?: Row[], leg?: number): LegCost[] {
  // The burn at the start of each part: leaving; then nothing past a moon on the way out (it lowered
  // the burn leaving); then each planet's flyby burn; then nothing past a moon on the way in.
  const starts = [r.departKms, ...(r.moonOut ? [0] : []), ...r.flybyKms, ...(r.moonIn ? [0] : [])];
  const own = rows && leg !== undefined ? rows.filter(x => x.leg === leg && x.kind !== 'stay') : [];
  const props = own.length ? [own.find(x => x.kind === 'departure')?.propUsed, ...own.filter(x => x.flyby).map(x => x.propUsed)] : [];
  const arrProp = own.length ? own.find(x => x.kind === 'arrival')?.propUsed : undefined;
  const n = starts.length;
  return starts.map((dv, k) => {
    const last = k === n - 1, p = props[k];
    return { dvKms: dv + (last ? r.arriveKms : 0), propT: p !== undefined && (!last || arrProp !== undefined) ? p + (last ? arrProp! : 0) : undefined,
      ...(k === 0 ? { departureKms: r.departKms, departurePropT: p } : {}), ...(last ? { arrivalKms: r.arriveKms, arrivalPropT: arrProp } : {}) };
  });
}

// The leg planner: lay a course stop by stop on the schematic map. Two panes side by side: on the
// left, where the course is now (read-only); on the right, where you click through to the next stop
// and confirm it. Not hooked up to voyages yet.

/** Quick picks: anywhere can be plotted to, so these are just the usual stops. */

/**
 * The leg planner works its sums out live from the orbits (patched conics), falling back on the stored
 * edges only where a place isn't modelled (routes to L-points, atmospheres). The stored-edge mode it
 * once had is gone; the voyage planner still flies on stored edges.
 */
/** The dev tool's hooks (Options → Developer tools): apply a run to the world, reset it, and what runs have added up to. */
export interface DevSim {
  simulate: (v: Voyage) => void; reset: () => void;
  state: { runs: number; debt: { cargo: Tally; cars: Tally }; excess: { cargo: Tally; cars: Tally }; last?: SimReport } | null;
}

export function LegPlanner({ onSaveVoyage, onSaveService, existingIds, dev }: { onSaveVoyage?: (v: Voyage) => void; onSaveService?: (s: Service) => void; existingIds?: Id[]; dev?: DevSim }) {
  const g = useGame();
  const w = g.world;
  const [course, setCourse] = useState<Id[]>([]);
  // The stops (by index in the course) plotted as passes: orbits passed through, not stopped at.
  const [passAt, setPassAt] = useState<number[]>([]);
  const [view, setView] = useState<SchematicView>(SYSTEM);
  const [pick, setPick] = useState<Id | undefined>();
  // The consist picker's consist: the movers, and a shortcut for the first stop's orders (Deploy).
  const [draft, setDraft] = useState<Consist | undefined>();
  const [picking, setPicking] = useState(false);
  // Each stop's orders (by its index in the course), and the stops whose orders are open.
  const [orders, setOrders] = useState<Orders>({});
  const [ordersOpen, setOrdersOpen] = useState<Record<number, boolean>>({});
  // Whether the voyage repeats: only where the course ends where it starts.
  const [repeats, setRepeats] = useState(false);
  // The parking orders for the train at the end of a course that doesn't repeat; none set: everything.
  const [parking, setParking] = useState<ParkingOrders | undefined>();
  const [parkingOpen, setParkingOpen] = useState(false);
  // The order being put together in an opened stop's panel.
  const [form, setForm] = useState<{ k: number; op: StopOrder['op']; car?: Id; place?: string; cargo?: Id; qty?: number } | undefined>();
  const [fixMsg, setFixMsg] = useState('');
  // The second step: the course broken into phases.
  // The steps after laying the course: the leg optimizer (each leg, one at a time; where the search
  // for better routes, flybys and the like, will go), then the voyage broken into phases.
  const [stage, setStage] = useState<'course' | 'phases' | 'route' | 'review'>('course');
  const [legSel, setLegSel] = useState<number | undefined>();
  // Legs the leg optimizer replaced (by leg index), and the flyby searches run, kept per leg so
  // optimizing one leg never redoes another's. A changed course drops whatever no longer fits.
  const [routes, setRoutes] = useState<Record<number, Routed>>({});
  const [searches, setSearches] = useState<Record<number, Search>>({});
  const [optSel, setOptSel] = useState<number | undefined>();
  // Why a stop couldn't be made a pass, for the stop it was tried on.
  const [passMsg, setPassMsg] = useState<{ k: number; text: string } | undefined>();
  // What Rebalance leg last said, for the leg it was pressed on.
  const [rebalMsg, setRebalMsg] = useState<{ leg: number; text: string } | undefined>();
  // Legs whose arrival options are shown (Optimize pressed), by leg index.
  const [arrivalsShown, setArrivalsShown] = useState<Record<number, boolean>>({});
  // Legs are optimized in order, since each leg's dates follow from the ones before: the first `done`
  // legs are settled (optimized, or kept as they were), leg `done` is next, the rest wait their turn.
  // Changing a settled leg resets every leg after it, to be optimized or kept again.
  const [done, setDone] = useState(0);
  // The propellants the leg optimizer may use (null: the defaults), and those each leg was optimized with.
  const [allowedPick, setAllowedPick] = useState<Id[] | null>(null);
  const [optProps, setOptProps] = useState<Record<number, Id[]>>({});
  // The options worked out for a leg (every allowed drive, each walked): kept until anything they depend on changes.
  const candCache = useRef(new Map<string, unknown>());
  const fits = (i: number, x: { from: Id; to: Id }) => course[i] === x.from && course[i + 1] === x.to;
  useEffect(() => {
    setLegSel(undefined); setOptSel(undefined);
    setRoutes(r => Object.fromEntries(Object.entries(r).filter(([i, x]) => fits(+i, x))));
    setSearches(r => Object.fromEntries(Object.entries(r).filter(([i, x]) => fits(+i, x))));
    setArrivalsShown({});
    setDone(0);
    setOrders(o => Object.fromEntries(Object.entries(o).filter(([k]) => +k < course.length)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course]);
  useEffect(() => setOptSel(undefined), [legSel]);
  // The orders along the course (none at a pass), checked on the train as it goes; and the train as it
  // leaves the first stop, which is what the legs are priced with.
  const ordersOn = useMemo(() => Object.fromEntries(Object.entries(orders).filter(([k]) => +k < course.length && !passAt.includes(+k))) as Orders, [orders, course, passAt]);
  const hasStation = useMemo(() => ({ station: (n: Id) => stationAt(g, n), loadRefusal: (n: Id, cargo: Id, into?: CarType) => loadRefusal(g, n, cargo, stockHere(g, n, cargo), into) }), [g]);
  const closes = course.length >= 2 && course[0] === course[course.length - 1];
  const repeatsOn = repeats && closes;
  const ordersRun = useMemo(() => runOrders(g.catalog, draft, course, ordersOn, hasStation, repeatsOn), [g, draft, course, ordersOn, repeatsOn]);
  const consist = useMemo(() => (draft ? trainConsist(g.catalog, draft, ordersRun.after[0] ?? emptyTrain()) : undefined), [g, draft, ordersRun]);
  const badOrders = Object.entries(ordersRun.checks).flatMap(([k, cs_]) => cs_.map((c, i) => ({ k: +k, i, c }))).filter(x => !x.c.ok);
  // A different consist prices every option differently (its drives, its mass): start the optimizing over.
  const consistKey = JSON.stringify(consist ?? null);
  const firstConsist = useRef(true);
  useEffect(() => {
    if (firstConsist.current) { firstConsist.current = false; return; }
    setRoutes({}); setSearches({}); setArrivalsShown({}); setDone(0); setOptSel(undefined); setLegSel(undefined);
    setAllowedPick(null); setOptProps({});
  }, [consistKey]);
  // The search runs in a worker, so the page stays responsive; one search at a time.
  const worker = useRef<Worker | null>(null);
  const searchId = useRef(0);
  // Crossing options take a moment to work out (a grid of dates and trip times): kept by leg and dates.
  const crossCache = useRef(new Map<string, CrossingOption[]>());
  useEffect(() => () => worker.current?.terminate(), []);
  const model = useMemo(() => new L0Model(w), [w]);
  const now = g.snapshot.now_d;
  const cs = consistStats(g.catalog, consist);
  const plan = useMemo(() => livePlanner(w, model, g.catalog, consist), [w, model, g.catalog, consist]);
  // A leg flown on a drive the leg optimizer chose is worked out on that drive.
  const legs = useMemo(() => course.slice(1).map((to, i) => {
    const dm = (piecesOf(routes[i]) as Pieces | undefined)?.drive?.mode;
    return (dm ? livePlanner(w, model, g.catalog, consist, dm) : plan)(course[i], to, now);
  }), [course, plan, now, routes, w, model, g.catalog, consist]);
  // The propellants the consist's movers burn, which are allowed by default (all but those only a
  // premium mode burns), and which the consist carries (in its tanks or tenders).
  const moverModes = cs.mover?.modes ?? [];
  const burnable = [...new Set(moverModes.map(m => m.propellant).filter((x): x is Id => !!x))];
  const onlyTagged = (p: Id, tag: string) => moverModes.filter(m => m.propellant === p).every(m => m.tags?.includes(tag));
  const defaultProps = burnable.filter(p => !onlyTagged(p, 'premium'));
  const allowed = allowedPick ?? defaultProps;
  const carried = (() => {
    if (!consist) return [] as Id[];
    const out = new Set<Id>();
    for (const car of consist.cars) if (car.cargo && car.qty > 0) out.add(car.cargo);
    if (cs.mover) for (const sp of ownSpaces(g.catalog, cs.mover)) { if (!sp.tank) continue; const f = ownFill(consist, sp); if (f.cargo && f.qty > 0) out.add(f.cargo); }
    return [...out];
  })();
  const abbr = (id: Id) => { const ct = g.catalog.cargo_types.find(c => c.id === id); return ct?.abbr || ct?.name || id; };
  /** A drive in a few words: its kind, its Isp, its propellant ("plasma 5,000 s, Ar"). */
  const modeLabel = (m: Mode) => `${m.kind.replace(/_/g, ' ')}${m.isp_s ? ` ${m.isp_s.toLocaleString('en-US')} s` : ''}${m.propellant ? `, ${abbr(m.propellant)}` : ''}`;
  const modeById = (id?: Id) => id ? moverModes.find(m => m.id === id) : undefined;
  const driveWords = (d: DrivePlan) => { const m = modeById(d.mode), sp = modeById(d.spiral);
    return `${m ? `${isLowThrust(m) ? 'spiral on' : 'on'} ${modeLabel(m)}` : d.mode}${sp ? `; spirals on ${modeLabel(sp)}` : ''}`; };
  const cycle = useMemo(() => cycleEstimate(course, now, plan, 'direct'), [course, now, plan]);
  // The breakdown is the walk: the course as the draft voyage it would be sent to Voyages as, walked
  // with the Planner's flags (best case by default).
  const [flags, setFlags] = useState<WalkFlags>(PLANNER_DEFAULTS);
  // The phases-and-states view, as in Voyages: the phase picked on the timeline, and how dates show.
  const [pickedRow, setPickedRow] = useState<number | undefined>();
  const [realMode, setRealMode] = useState<RealMode>('today');
  const pickRow = (row: number) => {
    setPickedRow(row);
    requestAnimationFrame(() => document.querySelector(`[data-rows~="${row}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  };
  const walked = useMemo(() => (stage !== 'course' && course.length >= 2 ? walkCourse(g, model, course, plan, consist, flags, 'planner-course', routes, ordersOn, repeatsOn) : undefined), [stage, g, model, course, plan, consist, flags, routes, ordersOn, repeatsOn]);
  // Each leg over its next 20 windows, from when the train is free to leave (leg optimizer step).
  const N_WINDOWS = 20;
  const windowsByLeg = useMemo(() => {
    if (stage !== 'route' || !walked || (cs.mode && isLowThrust(cs.mode))) return [] as (WindowStats | null)[]; // a slow spiral has no windows
    return course.slice(1).map((to, i) => {
      const r = flybyOf(routes[i]);
      if (r && r.via.length) return null; // a planetary flyby route (sandbox only): tied to its window
      if (isPass(routes[i]) || (i > 0 && isPass(routes[i - 1]))) return null; // a pass: tied to the moon's lineup
      // In a service, a crossing on fixed dates is a rule: its next 20 runs, each on its own window.
      const cr = piecesOf(routes[i])?.crossing, ready = readyDay(walked.result.rows, i);
      if (repeatsOn && cr) {
        const rule = crossingRule(w, course[i], to, cr.departDay, cr.tofD, cr.name === 'Leave now' ? cr.departDay : undefined);
        const st = rule && ruleStats(w, course[i], to, ready, rule, N_WINDOWS);
        return st ? { n: st.dvs.length, dvs: st.dvs, days: st.days, departs: [], median: st.median, min: st.min, max: st.max, medianDays: st.medianDays } : null;
      }
      return windowStats(w, course[i], to, ready, N_WINDOWS, !!r);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, walked, routes, repeatsOn]);
  const last = course[course.length - 1];
  const name = (id: Id) => nodeName(w, id);
  const order = course.length + 1;
  const pickName = (id: Id) => isPassId(id) ? `${name(nodeOfPick(id))} (pass)` : name(id);
  const lastIsPass = course.length > 0 && passAt.includes(course.length - 1);
  const lastPick = last && lastIsPass ? passId(last) : last;
  const title = !last ? `Order ${order}: pick where the course starts`
    : pick ? `Order ${order}: from ${pickName(lastPick)} to ${pickName(pick)}` : `Order ${order}: from ${pickName(lastPick)}, pick the next ${lastIsPass ? 'stop (a pass needs a stop after it)' : 'stop or pass'}`;

  // The pass offered beside an orbit in the plotter: whether it can be picked after the course so far.
  const passOffer = (node: Id): { ok: boolean; why: string } | undefined => {
    const n = w.nodes.find(x => x.id === node);
    if (!n || n.kind !== 'orbit' || n.close_approach || n.pass_through) return undefined;
    if (!course.length) return { ok: false, why: 'a course can\'t start with a pass' };
    if (lastIsPass) return { ok: false, why: 'two passes in a row: after a pass the course has to stop somewhere' };
    if (last === node) return { ok: false, why: 'the course is here already' };
    const r = passCheck(last!, node);
    return { ok: r.ok, why: r.text };
  };
  // Whether the stop picked can follow a pass (the pass's rule, now its far side is known).
  const afterPass = pick && lastIsPass ? passCheck(course[course.length - 2], last!, nodeOfPick(pick)) : undefined;
  const pickBlocked = !pick || nodeOfPick(pick) === last || (afterPass && !afterPass.ok) || (isPassId(pick) && !passOffer(nodeOfPick(pick))?.ok);
  const confirm = () => {
    if (!pick || pickBlocked) return;
    if (isPassId(pick)) setPassAt([...passAt, course.length]);
    setCourse([...course, nodeOfPick(pick)]); setPick(undefined);
  };
  const back = () => {
    if (!course.length) return;
    const k = course.length - 1, undone = course[k];
    setCourse(course.slice(0, -1));
    setPick(passAt.includes(k) ? passId(undone) : undone);
    setPassAt(passAt.filter(x => x !== k));
    setView(viewOf(w, undone));
  };
  const reset = () => { setCourse([]); setPassAt([]); setPick(undefined); setView(SYSTEM); };
  // What stops the course going on to the leg optimizer: a pass at the end, or a pass that can't be flown.
  const courseProblems = [
    ...(lastIsPass ? ['a course can\'t end with a pass: pick where it goes after it'] : []),
    ...passAt.filter(k => k < course.length - 1).map(k => passRule(k)).filter(r => !r.ok).map(r => r.text),
  ];
  // F confirms, unless you're typing somewhere.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'f' && e.key !== 'F') return;
      if (stage !== 'course') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      e.preventDefault();
      confirm();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  const epoch = w.epoch;
  const when = (d: number) => `${fromToday(Math.round(d), now)} (${calendarDate(d, epoch)})`;
  const km = (x: number) => Number.isFinite(x) ? `${x.toFixed(2)} km/s` : '—';
  const totalDv = legs.reduce((a, l) => a + l.dvKms, 0);
  const totalD = legs.reduce((a, l) => a + l.tripDays, 0);
  // The fix: fuel up (or trim the fuel) to just this Δv. See fixFuel for the order it goes in.
  const fix = (need: number) => {
    if (!consist) return;
    // Fuelling changes the first stop's orders: the consist is redeployed there as fuelled.
    const next = fixFuel(g.catalog, consist, need);
    setDraft({ ...next, count: draft?.count });
    const dep = consistToSetup(g.catalog, { ...next, count: draft?.count });
    setOrders(o => ({ ...o, [SETUP]: dep.setup, 0: dep.prep }));
    const after = consistStats(g.catalog, next).dvKms;
    setFixMsg(after + 1e-6 >= need ? `Fuelled to ${km(after)}.` : `Still short by ${km(need - after)}: no free coupler left for another tender.`);
  };
  const enough = (need: number) => !consist || !Number.isFinite(need) ? null : <>
    {cs.dvKms >= need ? <span className="good"> · enough ({km(cs.dvKms - need)} spare)</span> : <span className="bad"> · short by {km(need - cs.dvKms)}</span>}
    {' '}<button className="fix-btn" onClick={() => fix(need)} title={cs.dvKms >= need ? 'Empty fuel down to just enough: tenders first, last one first, then the mover' : 'Fill the mover, then its tenders, then add tenders on free couplers'}>{cs.dvKms >= need ? 'trim fuel' : 'fuel up'}</button>
  </>;
  /** The course with each flyby route's planets put in, for the course map: stops, which are flybys, and each part's cost. */
  function expanded(rows: Row[], costs: LegCost[], only?: number | number[], preview?: FlybyRoute | ArrivalOption | CrossingOption) {
    const out: Id[] = [], flybys: number[] = [], aero: number[] = [], tours: TourMark[] = [], spirals: SpiralMark[] = [], parts: LegCost[] = [];
    const legsShown = only === undefined ? course.slice(1).map((_, i) => i) : Array.isArray(only) ? only : [only];
    legsShown.forEach((i, k) => {
      if (k === 0) out.push(course[i]);
      const p = only === i && preview ? preview : routes[i];
      // Into a pass: the stop drawn as passed, not stopped at.
      if (isPass(p as Routed | undefined)) { parts.push(costs[i]); flybys.push(out.length); out.push(course[i + 1]); return; }
      // An arrival in pieces: a pass on the way (an aerocapture, or a perigee burn), a tour's squiggle, a spiral.
      const cross = p && 'tofD' in p ? p as CrossingOption : piecesOf(p as Routed)?.crossing;
      const arr = p && 'option' in p ? p as ArrivalOption : p && 'tofD' in p ? (p as CrossingOption).arrival : piecesOf(p as Routed)?.arrival;
      if (cross && !arr) { parts.push({ dvKms: cross.dvKms, departureKms: cross.departureKms, arrivalKms: cross.arrivalKms }); out.push(course[i + 1]); return; }
      if (arr) {
        const pic = arr.picture, dep = cross ? cross.departureKms : costs[i]?.departureKms ?? 0, mid = cross ? cross.transitKms : (costs[i]?.dvKms ?? 0) - (costs[i]?.departureKms ?? 0) - (costs[i]?.arrivalKms ?? 0);
        if (pic.pass || pic.via) {
          if (pic.pass) { (pic.pass.aero ? aero : flybys).push(out.length); out.push(pic.pass.node); parts.push({ dvKms: dep + Math.max(0, mid), departureKms: dep }); }
          if (pic.via) { flybys.push(out.length); out.push(pic.via); parts.push({ dvKms: 0 }); }
          parts.push({ dvKms: arr.impulsiveKms, arrivalKms: arr.impulsiveKms });
        } else parts.push({ dvKms: dep + Math.max(0, mid) + arr.impulsiveKms, departureKms: dep, arrivalKms: arr.impulsiveKms });
        if (pic.tour) tours.push({ stop: out.length, dir: 'in', note: 'moon tour' });
        if (pic.spiral) spirals.push({ stop: out.length, dir: pic.spiral, dv: pic.spiralDv });
        out.push(course[i + 1]);
        return;
      }
      // Flybys; anything else left (a departure assist alone) flies the leg's own crossing.
      const r = p && 'via' in p ? p as FlybyRoute : undefined;
      if (r) {
        for (const p of passesOf(r)) { flybys.push(out.length); out.push(FLYBY_NODE[p] ?? (w.nodes.some(n => n.id === `${p}_orbit`) ? `${p}_orbit` : w.nodes.find(n => n.body === p)?.id ?? p)); }
        parts.push(...routeParts(r, preview ? undefined : rows, preview ? undefined : i));
      } else { parts.push(costs[i]); spirals.push(...tractionSpirals(w, legs[i], out.length - 1, out.length)); }
      out.push(course[i + 1]);
    });
    return { course: out, flybys, aero, tours, spirals, costs: parts };

  }

  /** The day the train is free to leave a leg's first stop: after the stay before it, less any wait for a window. */
  function readyDay(rows: Row[], i: number) {
    const k = rows.findIndex(r => r.leg === i && r.kind !== 'stay');
    let j = k - 1;
    while (j >= 0 && rows[j].kind !== 'stay') j--;
    const st = rows[j];
    return st ? st.day + st.durationD - (st.waitD ?? 0) : now;
  }

  /** Settles leg i as it is now, or with a route in its place (undefined: as the Planner first had it), and resets every leg after it. */
  function commit(i: number, route: Routed | undefined | 'keep') {
    const after = (x: Record<number, unknown>) => Object.fromEntries(Object.entries(x).filter(([k]) => +k <= i));
    setRoutes(rs => { const n = after(rs) as Record<number, Routed>; if (route === undefined) delete n[i]; else if (route !== 'keep') n[i] = route; return n; });
    setSearches(s => after(s) as Record<number, Search>);
    setArrivalsShown(a => after(a) as Record<number, boolean>);
    // A leg into a pass is settled with the leg out of it: one leg, two rows.
    setDone(i + ((route === 'keep' ? isPass(routes[i]) : !!route && isPass(route)) ? 2 : 1));
    setOptSel(undefined);
    setLegSel(undefined);
  }

  /**
   * Whether the stop between legs k-1 and k (course[k]) can be passed, and how. For now the one kind
   * is the fall at a low orbit, between a moon above it and a far planet (the lunar fall at LEO, say). A pass can be entered from another planet's
   * system or left for one, but not both: that would be a planetary flyby (irregular, switched off).
   */
  function passRule(k: number): { ok: boolean; dir?: 'out' | 'in'; text: string } { return passCheck(course[k - 1], course[k], course[k + 1]); }
  /** Whether a pass at p works between a and b (b not picked yet: whether it still can). */
  function passCheck(a: Id, p: Id, b?: Id): { ok: boolean; dir?: 'out' | 'in'; text: string } {
    const P = planetOfId(p), A = planetOfId(a), B = b ? planetOfId(b) : undefined;
    if (b && A !== P && B !== P) return { ok: false, text: `can't pass: it would be entered from one planet's system and left for another's, a planetary flyby` };
    if (!passPlanet(w, p)) return { ok: false, text: `passing ${name(p)} isn't modelled: a pass is at a low orbit under a moon (a fall between the moon and a far planet)` };
    const planetName = w.bodies.find(x => x.id === P)?.name ?? P;
    if (fallMoon(w, p, a) && (!b || B !== P)) {
      const f = fallOf(w, p, a)!;
      return { ok: true, dir: 'out', text: b ? `pass: leave ${name(a)} onto ${f.name}, and at its perigee, at ${name(p)}'s height, burn for ${name(b)}` : `pass: onto ${f.name} from ${name(a)}, burning at ${name(p)}'s height for another planet (pick it next)` };
    }
    if (A !== P && (!b || fallMoon(w, p, b))) {
      const f = b ? fallOf(w, p, b)! : undefined;
      return { ok: true, dir: 'in', text: f ? `pass: at ${name(p)}'s height, burn down onto ${f.name}, which climbs to ${name(b!)} in ${Math.round(f.days * 10) / 10} days` : `pass: at ${name(p)}'s height, burn onto a fall up to one of ${planetName}'s moons (pick where there next: its orbit, surface or L1/L2)` };
    }
    return { ok: false, text: fallMoon(w, p, a) ? `a fall from ${name(a)} through ${name(p)} goes on to another planet, not somewhere around ${planetName}`
      : A !== P ? `from another planet, a pass at ${name(p)} goes on up to one of ${planetName}'s moons (its orbit, surface or L1/L2)`
      : `passing ${name(p)} from here isn't modelled: a fall runs between a moon above it and a far planet` };
  }
  function planetOfId(id: Id): string | undefined { let b = w.bodies.find(x => x.id === w.nodes.find(n => n.id === id)?.body); while (b && b.parent && b.parent !== 'sun') b = w.bodies.find(x => x.id === b!.parent); return b?.id; }

  /** The days the moon lines up for a pass at course[k], from when the train is ready, around the crossing's window. */
  const passCache = useRef(new Map<string, FallPass[]>());
  function passLineups(k: number, rows: Row[]): FallPass[] {
    const rule = passRule(k);
    if (!rule.ok || !rule.dir) return [];
    const ready = readyDay(rows, k - 1), a = course[k - 1], p = course[k], b = course[k + 1], f = fallOf(w, p, rule.dir === 'out' ? a : b);
    if (!f) return [];
    const key = `${k}|${a}|${b}|${Math.round(ready * 10)}`;
    if (passCache.current.has(key)) return passCache.current.get(key)!;
    let found: FallPass[] = [];
    if (rule.dir === 'out') {
      const win = liveLeg(w, p, b, ready + f.days, { low: false });
      if (!('unsupported' in win) && win.departDay !== undefined) found = fallLineups(w, f, 'out', b, Math.max(ready + f.days, win.departDay - 60), win.departDay + 60, win.tripDays);
    } else {
      const win = liveLeg(w, a, p, ready, { low: false });
      if (!('unsupported' in win) && win.departDay !== undefined) {
        const at = win.departDay + win.tripDays;
        found = fallLineups(w, f, 'in', a, Math.max(ready + win.tripDays * 0.8, at - 60), at + 60, win.tripDays).filter(x => x.burnDay - x.tofD >= ready - 0.25);
      }
    }
    passCache.current.set(key, found);
    return found;
  }
  // The passes plotted: each made a pass (the cheapest lineup) once the legs before it are settled.
  useEffect(() => {
    if (stage !== 'route' || !walked) return;
    for (const k of [...passAt].sort((a, b) => a - b)) {
      if (k >= course.length - 1 || isPass(routes[k - 1])) continue;
      if (done < k - 1) return;
      setPass(k, true);
      return;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, walked, passAt, routes, done]);
  /** Make course[k] a pass (the cheapest lineup), merging legs k-1 and k into one to settle; or a stop again. */
  function setPass(k: number, on: boolean) {
    if (!walked) return;
    const keep = <T,>(x: Record<number, T>) => Object.fromEntries(Object.entries(x).filter(([j]) => +j < k - 1)) as Record<number, T>;
    if (!on) {
      setRoutes(rs => keep(rs)); setSearches(x => keep(x)); setArrivalsShown(x => keep(x));
      setDone(d => Math.min(d, k - 1)); setOptSel(undefined); setLegSel(undefined); setPassMsg(undefined);
      return;
    }
    const ls = passLineups(k, walked.result.rows);
    if (!ls.length) { setPassMsg({ k, text: 'Can\'t be flown: the moon never lines up for this pass around the window. Go back to the course plotter and make it a stop.' }); return; }
    const best = ls.reduce((x, y) => (passTotal(x) <= passTotal(y) ? x : y));
    setRoutes(rs => ({ ...keep(rs), [k - 1]: { pass: best, from: course[k - 1], to: course[k] } }));
    setSearches(x => keep(x)); setArrivalsShown(x => ({ ...keep(x), [k - 1]: true }));
    setDone(d => Math.min(d, k - 1)); setOptSel(undefined); setLegSel(k - 1); setPassMsg(undefined);
  }

  /**
   * Rebalance leg i: re-pick its crossing (when it leaves, how long it takes) for the least propellant,
   * keeping how it departs (an assist's throw) and arrives (its arrival option, worked out again at the
   * new arrival speed), each km/s priced by the drive that makes it. Settles the leg if it changes.
   */
  function doRebalance(i: number) {
    if (!walked || !consist || !cs.mode?.isp_s) return;
    const rows = walked.result.rows, ready = readyDay(rows, i), from = course[i], to = course[i + 1];
    const win = liveLeg(w, from, to, ready, { low: false });
    if ('unsupported' in win || win.departDay === undefined) { setRebalMsg({ leg: i, text: 'Nothing to rebalance: no crossing between planets here.' }); return; }
    const cur = piecesOf(routes[i]) ?? {}, G0 = 9.80665e-3;
    const low = g.catalog.mover_classes.find(m => m.id === consist.mover)?.modes.find(isTractionMode);
    const r = rebalance(w, from, to, ready, win.departDay, win.departDay + win.tripDays,
      { assistKms: cur.departure?.dvKms ?? 0, arrivalOption: cur.arrival?.option, veHigh: cs.mode.isp_s * G0, veLow: low?.isp_s ? low.isp_s * G0 : undefined });
    const own = rows.filter(x => x.leg === i && x.kind !== 'stay'), depNow = own[0]?.day, tripNow = own.reduce((a, x) => a + x.durationD, 0);
    if (!r) { setRebalMsg({ leg: i, text: 'No crossing found to rebalance to.' }); return; }
    const transit = own.find(x => x.kind === 'transit')?.durationD;
    const next: Routed = { ...cur, crossing: r, arrival: cur.arrival ? r.arrival : undefined, from, to };
    // The search prices each km/s by its drive but on a grid of fixed dates; fly the pick to be sure it
    // really burns less than the leg as it stands (which may already sit between grid points, or trim
    // its plane change on the traction drive).
    const trial = walkCourse(g, model, course, plan, consist, flags, 'planner-course', { ...routes, [i]: next } as Record<number, Routed>, ordersOn, repeatsOn).result;
    const tOwn = trial.rows.filter(x => x.leg === i && x.kind !== 'stay');
    const propNow = own.reduce((a, x) => a + x.propUsed, 0), propNew = tOwn.reduce((a, x) => a + x.propUsed, 0);
    const shortNow = own.some(x => x.short || x.scrub), shortNew = tOwn.some(x => x.short || x.scrub);
    const same = depNow !== undefined && Math.abs(r.departDay - depNow) <= 1 && transit !== undefined && Math.abs(r.tofD - transit) <= 1;
    const better = shortNow && !shortNew || (shortNow === shortNew && (shortNow ? tOwn.reduce((a, x) => a + x.dvOwn, 0) < own.reduce((a, x) => a + x.dvOwn, 0) - 0.005 : propNew < propNow - 0.05));
    if (same || !better) {
      setRebalMsg({ leg: i, text: 'Already balanced: no other crossing burns less propellant.' });
      setLegSel(i);
      return;
    }
    commit(i, next);
    setLegSel(i);
    setRebalMsg({ leg: i, text: `Rebalanced: leaves ${calendarDate(r.departDay, epoch)}, ${days(r.tofD)} crossing${depNow !== undefined ? ` (was ${calendarDate(depNow, epoch)}, ${days(transit ?? tripNow)})` : ''}; ${fmtMass(propNow - propNew)} less propellant.` });
  }

  function optimize(i: number) {
    if (!walked) return;
    const from = course[i], to = course[i + 1], id = ++searchId.current;
    setArrivalsShown(a => ({ ...a, [i]: true }));
    setOptProps(o => ({ ...o, [i]: allowed }));
    // Moon flybys need a high-thrust drive, and its propellant allowed: otherwise only the other options are shown.
    if (cs.mode && (isLowThrust(cs.mode) || (cs.mode.propellant && !allowed.includes(cs.mode.propellant)))) { setSearches(s => ({ ...s, [i]: { leg: i, from, to, id, total: 0, tried: 0, done: true, found: [] } })); setOptSel(undefined); return; }
    worker.current?.terminate();
    worker.current = new Worker(new URL('../planner/flybyWorker.ts', import.meta.url), { type: 'module' });
    setSearches(s => ({ ...s, [i]: { leg: i, from, to, id, total: 0, tried: 0, done: false, found: [] } }));
    setOptSel(undefined);
    worker.current.onmessage = (e: MessageEvent<FlybyReply>) => {
      const m = e.data;
      if (m.id !== searchId.current) return;
      setSearches(s => {
        const cur = s[i];
        if (!cur || cur.id !== m.id) return s;
        if (m.kind === 'start') return { ...s, [i]: { ...cur, total: m.total } };
        if (m.kind === 'found') return { ...s, [i]: { ...cur, tried: cur.tried + 1, found: m.route ? [...cur.found, m.route] : cur.found } };
        return { ...s, [i]: { ...cur, done: true } };
      });
    };
    const req: FlybyRequest = { id, world: w, from, to, earliest: readyDay(walked.result.rows, i) };
    worker.current.postMessage(req);
  }

  /** Whether leg i runs between planets (the optimizer has something to offer), not inside one planet's system. */
  function legBetween(i: number) {
    const planetOf = (id: Id): string | undefined => { let b = w.bodies.find(x => x.id === w.nodes.find(n => n.id === id)?.body); while (b && b.parent && b.parent !== 'sun') b = w.bodies.find(x => x.id === b!.parent); return b?.id; };
    const a = planetOf(course[i]), b = planetOf(course[i + 1]);
    return !!a && !!b && a !== b;
  }

  function routeView() {
    if (!walked) return null;
    const r = walked.result, rows = r.rows, fuel = !!consist;
    const costs = legCosts(rows, course.length - 1, fuel);
    // Each leg as the walk flies it: when it leaves, how long it takes, whether it runs short.
    const legRows = course.slice(1).map((to, i) => {
      const own = rows.filter(x => x.leg === i && x.kind !== 'stay');
      const depart = own[0]?.day, trip = own.reduce((a, x) => a + x.durationD, 0);
      return { from: course[i], to, plan: legs[i], cost: costs[i], depart, arrive: depart !== undefined ? depart + trip : undefined, trip, short: own.some(x => x.short || x.scrub), shortBy: shortOf(own), route: routes[i] };
    });
    const sel = legSel !== undefined ? legRows[legSel] : undefined;
    const search = legSel !== undefined ? searches[legSel] : undefined;
    const planetName = (p: Id) => w.bodies.find(b => b.id === p)?.name ?? p;
    // "by way of Venus, Earth; past the Moon leaving and Ganymede arriving"
    const routeWords = (r: FlybyRoute) => {
      const ends = [r.moonOut && `${planetName(r.moonOut)} leaving`, r.moonIn && `${planetName(r.moonIn)} arriving`].filter(Boolean).join(' and ');
      return [r.via.length ? `by way of ${r.via.map(planetName).join(', ')}` : 'direct', ends && `past ${ends}`].filter(Boolean).join('; ');
    };
    // A leg into a pass is optimized with the leg out of it, as one: its pass dates, for now.
    const passSel = legSel !== undefined && isPass(routes[legSel]);
    const between = legSel !== undefined && !passSel && legBetween(legSel);
    const second = (i: number) => i > 0 && isPass(routes[i - 1]);
    const cols = fuel ? 9 : 8;
    // Each lineup for the pass picked, walked as the voyage would fly it (both legs).
    const passDates = (() => {
      if (legSel === undefined || !passSel || !arrivalsShown[legSel]) return [];
      const cur = (routes[legSel] as PassRoute).pass;
      return passLineups(legSel + 1, rows).map(p => {
        const res = walkCourse(g, model, course, plan, consist, flags, 'planner-course', { ...routes, [legSel]: { pass: p, from: course[legSel], to: course[legSel + 1] } } as Record<number, Routed>, ordersOn, repeatsOn).result;
        const own = res.rows.filter(x => (x.leg === legSel || x.leg === legSel + 1) && x.kind !== 'stay'), lastRow = own[own.length - 1];
        return { p, dv: own.reduce((a, x) => a + x.dvOwn, 0), prop: own.reduce((a, x) => a + x.propUsed, 0), depart: own[0]?.day ?? p.burnDay, arrive: lastRow ? lastRow.day + lastRow.durationD : p.burnDay,
          short: own.some(x => x.short || x.scrub), shortBy: shortOf(own), chosen: Math.abs(p.burnDay - cur.burnDay) < 0.5 };
      }).sort((a, b) => a.p.burnDay - b.p.burnDay);
    })();
    const passOwn = (rs: Row[], i: number) => rs.filter(x => (x.leg === i || x.leg === i + 1) && x.kind !== 'stay');
    // The stop between two legs: a stop, or a pass, and the switch between them where a pass is possible.
    const nodeCell = (k: number) => {
      // Passes are plotted in the course plotter: here they're shown, not switched.
      const isP = isPass(routes[k - 1]), plotted = passAt.includes(k);
      return <span className="lp-node-cell">
        <span className="lp-node-name">{name(course[k])}</span> <span className={plotted ? 'live-tag' : 'muted small'}>{plotted ? 'pass' : 'stop'}</span>
        {plotted && <span className="muted small"> {isP ? passRule(k).text : done < k - 1 ? `a pass, worked out once leg ${k} is reached` : ''}</span>}
        {passMsg?.k === k && <span className="warn small"> {passMsg.text}</span>}
      </span>;
    };
    // The leg through a pass: its dates (each day the moon lines up), against the dates as they stand.
    const passPanel = () => {
      const i = legSel!, cur = passOwn(rows, i), curProp = cur.reduce((a, x) => a + x.propUsed, 0), curDv = cur.reduce((a, x) => a + x.dvOwn, 0);
      const curEnd = cur.length ? cur[cur.length - 1].day + cur[cur.length - 1].durationD : NaN;
      return <tr className="lp-panel-row"><td colSpan={fuel ? 10 : 9}>
        <div className="lp-leg-head">
          <h3 className="lp-leg-title">Leg {i + 1}: {name(course[i])} → {name(course[i + 1])} (pass) → {name(course[i + 2])}</h3>
          {i === done && <button className="primary" onClick={() => commit(i, 'keep')} title="Keep the pass on these dates and go on to the next leg">Keep as is</button>}
          {i > done && <span className="muted small">Settle leg {done + 1} first.</span>}
        </div>
        <div className="lp-options">
          <p className="muted small"><strong>Pass dates:</strong> the moon lines up for the pass about once each time it goes round (a month for the Moon, about 17 days for Callisto), for a few hours: each day it does around the crossing's window, from when the train is ready, walked as the voyage would fly it (both rows). The perigee burn can't be split over orbits, so it costs a finite burn at the train's thrust. Cheaper and faster ways to finish a leg through a pass come later.</p>
          {passDates.length ? <table className="lp-route lp-opts">
            <thead><tr><th>Perigee burn</th><th>Needs</th><th>Sets out</th><th>Arrives</th><th>Trip</th><th title="The ship's own burns, over both rows">Δv</th>{fuel && <th>Propellant</th>}<th>Change</th><th /></tr></thead>
            <tbody>{passDates.map((x, j) => <tr key={j} className={[j === optSel ? 'selected' : '', x.short ? 'runs-short' : ''].join(' ')} onClick={() => setOptSel(j === optSel ? undefined : j)}
              title={`Perigee burn ${x.p.perigeeKms.toFixed(2)} km/s impulsive (${x.p.planeKms.toFixed(2)} of it turning the plane), mid-course ${x.p.midKms.toFixed(2)}, at ${name(x.p.other)} ${x.p.otherKms.toFixed(2)}; v∞ at the pass ${x.p.vinf.toFixed(2)} km/s; the moon ${Math.abs(x.p.missDeg).toFixed(2)}° off its lineup`}>
              <td>{when(x.p.burnDay)}{x.chosen ? <span className="muted small"> · as it stands</span> : null}</td>
              <td>{consist ? (x.short ? <span className="bad">runs short</span> : <span className="good">can fly it</span>) : <span className="warn">needs an impulsive drive</span>}</td>
              <td>{when(x.depart)}</td>
              <td>{when(x.arrive)}</td>
              <td>{days(Math.round(x.arrive - x.depart))}</td>
              <td>{x.dv.toFixed(2)}</td>
              {fuel && <td>{propCell(x.prop, x.short, x.shortBy)}</td>}
              <td>{consist && !x.short && !cur.some(r => r.short || r.scrub) ? <><span className={x.prop - curProp < 0 ? 'good' : x.prop - curProp > 0 ? 'warn' : 'muted'}>{x.prop - curProp > 0 ? '+' : x.prop - curProp < 0 ? '−' : '±'}{fmtMass(Math.abs(x.prop - curProp))}</span> · </> : null}
                <span className="muted">{x.dv - curDv > 0 ? '+' : x.dv - curDv < 0 ? '−' : '±'}{Math.abs(x.dv - curDv).toFixed(2)} km/s</span>
                {Number.isFinite(curEnd) ? <> · {Math.abs(x.arrive - curEnd) < 0.5 ? <span className="muted">same day</span> : <span className={x.arrive > curEnd ? 'warn' : 'good'}>{x.arrive > curEnd ? `${days(Math.round(x.arrive - curEnd))} later` : `${days(Math.round(curEnd - x.arrive))} sooner`}</span>}</> : ''}</td>
              <td>{j === optSel && !x.chosen && i <= done && <button className="primary" onClick={e => { e.stopPropagation(); commit(i, { pass: x.p, from: course[i], to: course[i + 1] }); }} title="Pass on these dates">Replace</button>}</td>
            </tr>)}</tbody>
          </table> : <p className="warn small">The moon doesn't line up for this pass around the window.</p>}
        </div>
        {shown && <CourseMap world={w} course={shown.course} flybys={shown.flybys} aero={shown.aero} tours={shown.tours} spirals={shown.spirals} costs={shown.costs} fuel={fuel} title="This leg, through the pass" />}
      </td></tr>;
    };
    const why = !between ? 'Optimizing is for legs between planets, for now' : undefined;
    // The options, best first; compared with the leg as it stands in the table.
    const options = search ? [...search.found].sort((x, y) => x.dvKms - y.dvKms) : [];
    const better = sel ? options.filter(o => o.dvKms < sel.cost.dvKms - 0.01) : [];
    // The ways to arrive the surrogates cover, each walked as the voyage would fly it: what it costs
    // the ship's own drives, its propellant, when it arrives, and what the consist lacks for it.
    const ownDv = (rs: Row[], i: number) => rs.filter(x => x.leg === i && x.kind !== 'stay').reduce((a, x) => a + x.dvOwn, 0);
    // The leg's choices so far (a departure, a crossing, an arrival): each option changes one, keeping the rest.
    const cur: Pieces = (legSel !== undefined && piecesOf(routes[legSel])) || {};
    // With a consist the options rank by propellant, which prices each burn by the drive that makes it
    // (a traction drive's km/s cost far less than an NTR's): the ones it can fly first, then those that
    // run short, then those it lacks something for. With none, by the ship's own Δv.
    const rank = <T extends { dv: number; prop: number; lack?: string[]; short: boolean }>(xs: T[]) => consist
      ? [...xs].sort((a, b) => { const ga = a.lack?.length ? 2 : a.short ? 1 : 0, gb = b.lack?.length ? 2 : b.short ? 1 : 0; return ga - gb || (ga === 0 ? a.prop - b.prop : 0) || a.dv - b.dv; })
      : [...xs].sort((a, b) => a.dv - b.dv);
    // Every way the optimizer offers to fly the leg, on every drive the allowed propellants leave: the
    // leg's main burns on each allowed impulsive mode, an arrival's spirals on each allowed low-thrust
    // mode, or the whole leg spiralled on a low-thrust mode. Each walked as the voyage would fly it. Of the
    // ways that differ only in their drives and burn the same propellants, those beaten on both cost and
    // arrival go: the Isambard's three argon modes keep only the ones that trade propellant for time.
    type Cand = { key: string; kind: 'drive' | 'arrival' | 'crossing'; route: Pieces; o?: ArrivalOption; c?: CrossingOption; main?: Mode; spiral?: Mode;
      dv: number; prop: number; arrive?: number; depart?: number; lack?: string[]; short: boolean; shortBy: number; props: Id[] };
    const legProps = legSel !== undefined ? optProps[legSel] ?? allowed : allowed;
    const cands: Cand[] = (() => {
      if (!sel || legSel === undefined || !arrivalsShown[legSel] || !between) return [];
      const key = JSON.stringify([legSel, course, consistKey, routes, legProps, flags.mode, done]);
      const hit = candCache.current.get(key) as Cand[] | undefined;
      if (hit) return hit;
      const okP = (m: Mode) => !m.propellant || legProps.includes(m.propellant);
      const imps: (Mode | undefined)[] = consist ? moverModes.filter(m => !isLowThrust(m) && okP(m)) : [undefined];
      const lows = moverModes.filter(m => isLowThrust(m) && okP(m));
      // Always recorded with a consist, so the corrections on the way are on the drives chosen too (left to
      // itself the walk does them on the most accurate drive, whatever its propellant).
      const driveOf = (main?: Mode, spiral?: Mode): DrivePlan | undefined => !main ? undefined : { mode: main.id, ...(spiral ? { spiral: spiral.id } : {}) };
      const norm = (d?: DrivePlan) => JSON.stringify(d ?? (cs.mode ? { mode: cs.mode.id } : null));
      const noneAboard = (...ms: (Mode | undefined)[]) => [...new Set(ms.filter((m): m is Mode => !!m?.propellant && !carried.includes(m.propellant)).map(m => `no ${abbr(m.propellant!)} aboard`))];
      const same = (r: Pieces) => (r.arrival?.option ?? '') === (cur.arrival?.option ?? '') && (r.crossing?.id ?? '') === (cur.crossing?.id ?? '') && norm(r.drive) === norm(cur.drive);
      const walkOne = (base: Omit<Cand, 'dv' | 'prop' | 'arrive' | 'depart' | 'short' | 'shortBy' | 'props'>): Cand => {
        const res = walkCourse(g, model, course, plan, consist, flags, 'planner-course', { ...routes, [legSel]: { ...base.route, from: sel.from, to: sel.to } } as Record<number, Routed>, ordersOn, repeatsOn).result;
        const own = res.rows.filter(x => x.leg === legSel && x.kind !== 'stay'), last = own[own.length - 1];
        const props = [...new Set(own.flatMap(x => Object.entries(x.propUsedBy ?? {}).filter(([, q]) => q > 0).map(([k]) => k)))].sort();
        return { ...base, dv: ownDv(res.rows, legSel), prop: own.reduce((a, x) => a + x.propUsed, 0), arrive: last ? last.day + last.durationD : undefined, depart: own[0]?.day,
          short: own.some(x => x.short || x.scrub), shortBy: shortOf(own), props };
      };
      const out: Cand[] = [];
      // The leg itself on each other drive: another impulsive mode, or a low-thrust one spiralling the whole way.
      if (consist) for (const m of [...imps, ...lows] as Mode[]) {
        const route: Pieces = { departure: cur.departure, drive: driveOf(m) };
        if (same(route)) continue;
        out.push(walkOne({ key: 'd' + m.id, kind: 'drive', route, main: m, lack: noneAboard(m) }));
      }
      // The arrivals the surrogates cover, with their spirals on each allowed low-thrust mode.
      const l = liveLeg(w, sel.from, sel.to, sel.depart ?? readyDay(rows, legSel), { low: false });
      if (imps.length && !('unsupported' in l) && l.vinfIn !== undefined) for (const o of arrivalOptions(w, sel.to, l.vinfIn)) for (const m of imps) {
        const sps: (Mode | undefined)[] = o.needs.traction && consist ? lows : [undefined];
        if (o.needs.traction && consist && !sps.length) continue; // no allowed drive to spiral on
        for (const sp of sps) {
          const route: Pieces = { departure: cur.departure, crossing: cur.crossing, arrival: o, drive: driveOf(m, sp) };
          if (same(route)) continue;
          out.push(walkOne({ key: `a${o.option}|${m?.id ?? ''}|${sp?.id ?? ''}`, kind: 'arrival', route, o, main: m, spiral: sp,
            lack: consist ? [...(missing(g.catalog, o, consist) ?? []), ...noneAboard(m, sp)] : undefined }));
        }
      }
      // Faster crossings on fixed dates, on each allowed impulsive mode.
      if (imps.length && sel.depart !== undefined && sel.arrive !== undefined) {
        const ready = readyDay(rows, legSel), ck = `${legSel}|${sel.from}|${sel.to}|${Math.round(ready)}|${Math.round(sel.depart)}|${Math.round(sel.arrive)}`;
        if (!crossCache.current.has(ck)) crossCache.current.set(ck, crossingOptions(w, g.catalog, sel.from, sel.to, ready, sel.depart, sel.arrive));
        for (const c of crossCache.current.get(ck)!) for (const m of imps) {
          const route: Pieces = { departure: cur.departure, crossing: c, arrival: c.arrival, drive: driveOf(m) };
          out.push(walkOne({ key: `c${c.id}|${m?.id ?? ''}`, kind: 'crossing', route, c, main: m,
            lack: consist ? [...(c.arrival ? missing(g.catalog, c.arrival, consist) ?? [] : []), ...noneAboard(m)] : undefined }));
        }
      }
      // Drop the ways beaten on both cost and arrival by another that differs only in its drives and burns the same propellants.
      // With a consist, the propellant it needs: what it burns, and what it would need on top where it runs short.
      const costOf = (x: Cand) => consist ? x.prop + x.shortBy : x.dv;
      const groupOf = (x: Cand) => `${x.kind}|${x.o?.option ?? x.c?.id ?? ''}|${x.props.join(',')}`;
      const kept = out.filter(x => !out.some(y => y !== x && groupOf(y) === groupOf(x) && costOf(y) <= costOf(x) + 1e-6 && (y.arrive ?? Infinity) <= (x.arrive ?? Infinity) + 0.5
        && (costOf(y) < costOf(x) - 1e-6 || (y.arrive ?? Infinity) < (x.arrive ?? Infinity) - 0.5 || y.key < x.key)));
      candCache.current.set(key, kept);
      return kept;
    })();
    const baseDv = legSel !== undefined ? ownDv(rows, legSel) : 0;
    const baseShortBy = legSel !== undefined ? shortOf(rows.filter(x => x.leg === legSel && x.kind !== 'stay')) : 0;
    // A train that runs short burns all it has, so its propellant says nothing: those rank, and compare, by Δv.
    const baseShort = legSel !== undefined && rows.some(x => x.leg === legSel && (x.short || x.scrub));
    const baseProp = legSel !== undefined ? rows.filter(x => x.leg === legSel && x.kind !== 'stay').reduce((a, x) => a + x.propUsed, 0) : 0;
    const signT = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : '±'}${fmtMass(Math.abs(x))}`;
    // The change against the leg as it stands: propellant first with a consist, then Δv, then time.
    const change = (prop: number, dv: number, bad: boolean, dT: number, short = false) => { const byProp = !!consist && !bad && !short && !baseShort; return <>
      {byProp ? <><span className={prop - baseProp < 0 ? 'good' : 'warn'}>{signT(prop - baseProp)}</span> · </> : null}
      <span className={byProp ? 'muted' : dv - baseDv < 0 ? 'good' : 'warn'}>{sign(dv - baseDv)} km/s</span>
      {Number.isFinite(dT) ? <> · {Math.abs(dT) < 0.5 ? <span className="muted">same day</span> : <span className={dT > 0 ? 'warn' : 'good'}>{dT > 0 ? `${days(dT)} later` : `${days(-dT)} sooner`}</span>}</> : ''}</>; };
    // Departure: the assists at the first stop (the LEO tether), against burning the whole departure.
    const departures = rank((() => {
      if (!sel || legSel === undefined || !arrivalsShown[legSel] || !between) return [];
      const opts = departureOptions(w, g.catalog, sel.from);
      if (!opts.length) return [];
      return [undefined, ...opts].map(d => {
        const res = walkCourse(g, model, course, plan, consist, flags, 'planner-course', { ...routes, [legSel]: { ...cur, departure: d, from: sel.from, to: sel.to } } as Record<number, Routed>, ordersOn, repeatsOn).result;
        const own = res.rows.filter(x => x.leg === legSel && x.kind !== 'stay'), dep = own.find(x => x.kind === 'departure');
        return { d, dv: ownDv(res.rows, legSel), prop: own.reduce((a, x) => a + x.propUsed, 0), short: own.some(x => x.short || x.scrub), shortBy: shortOf(own), lack: consist ? [] as string[] : undefined,
          depOwn: dep?.dvOwn ?? 0, depExt: dep?.dvExt ?? 0, arrive: own.length ? own[own.length - 1].day + own[own.length - 1].durationD : undefined };
      });
    })());
    const nFly = better.length, nCand = cands.length;
    const opt = optSel !== undefined && optSel < nFly ? better[optSel] : undefined;
    const candOpt = optSel !== undefined && optSel >= nFly && optSel < nFly + nCand ? cands[optSel - nFly] : undefined;
    const shown = sel && legSel !== undefined ? (passSel ? expanded(rows, costs, [legSel, legSel + 1]) : expanded(rows, costs, legSel, opt ?? candOpt?.c ?? candOpt?.o)) : undefined;
    // Voyage totals: from setting out to the end of the last leg.
    const open = rows.findIndex(x => x.prep);
    const t0 = rows.find((x, k) => k > open && x.kind !== 'stay')?.day ?? now;
    const lastRow = rows[rows.length - 1];
    const end = lastRow ? lastRow.day + lastRow.durationD : t0;
    const sign = (x: number, d = 2) => `${x > 0 ? '+' : x < 0 ? '−' : '±'}${Math.abs(x).toFixed(d)}`;
    return <>
      <div className="lp-phase-head">
        <button onClick={() => setStage('phases')}>← Back to the phase customizer</button>
        <p className="order-title"><strong>Leg optimizer</strong> <span className="muted">· {course.map(name).join(' → ')}{consist && cs.mover ? ` · ${cs.mover.name}${cs.count > 1 ? ` × ${cs.count}` : ''}` : ' · no consist: Δv only'}</span></p>
        <button className="primary" onClick={() => setStage('review')} title="On to the review: the voyage walked phase by phase, as Voyages will check it">Next: review →</button>
      </div>
      {consist && burnable.length > 0 && <p className="lp-props small">
        <span className="muted">Propellants the optimizer may use:</span>{' '}
        {burnable.map(p => { const on = allowed.includes(p), tag = onlyTagged(p, 'premium') ? 'premium' : onlyTagged(p, 'offspec') ? 'off spec' : '';
          return <button key={p} className={'chip-btn' + (on ? ' sel' : '')} aria-pressed={on} onClick={() => setAllowedPick(on ? allowed.filter(x => x !== p) : [...allowed, p])}
            title={`${on ? 'Allowed' : 'Not allowed'}: ${moverModes.filter(m => m.propellant === p).map(modeLabel).join('; ')}${carried.includes(p) ? '' : '. None aboard: the consist carries none'}`}>{abbr(p)}{tag ? <span className="muted"> · {tag}</span> : null}{carried.includes(p) ? '' : <span className="muted"> · none aboard</span>}</button>; })}
        {' '}<button className="link" onClick={() => setAllowedPick(burnable.filter(p => carried.includes(p)))}>only what the consist carries</button>
        {' · '}<button className="link" onClick={() => setAllowedPick(null)}>reset</button>
        <span className="muted"> · used when you press Optimize: legs already optimized keep theirs</span></p>}
      <table className="lp-route">
        <thead><tr><th>#</th><th title="Legs are optimized in order: each one's dates follow from the ones before">Step</th><th>Leg</th><th>Way</th><th>Departs</th><th>Trip</th><th>Δv</th>{fuel && <th>Propellant</th>}<th title={`The leg over its next ${N_WINDOWS} windows: the median Δv, and the range`}>Over {N_WINDOWS} windows</th></tr></thead>
        <tbody>{legRows.map((l, i) => { const li = second(i) ? i - 1 : i, into = isPass(l.route) ? (l.route as PassRoute).pass : undefined, outOf = second(i) ? (routes[i - 1] as PassRoute).pass : undefined; return <Fragment key={i}><tr className={[li === legSel ? 'selected' : '', l.short ? 'runs-short' : '', li > done ? 'lp-waiting' : '', into ? 'lp-pass-top' : '', outOf ? 'lp-pass-bottom' : ''].join(' ')} onClick={() => setLegSel(li === legSel ? undefined : li)} tabIndex={0}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setLegSel(li === legSel ? undefined : li); } }}>
          <td>{i + 1}</td>
          <td className="lp-step" onClick={e => e.stopPropagation()}>{outOf ? <span className="muted small">with leg {i}, through the pass</span>
            : into ? (i < done ? <><span className="good" title="Settled with the pass, both rows">✓ pass</span> <button className="link" onClick={() => { setLegSel(i); setArrivalsShown(a => ({ ...a, [i]: true })); }} title="Change this leg (resets the legs after it)">change</button></>
              : i === done ? <button className="primary" onClick={() => { setLegSel(i); setArrivalsShown(a => ({ ...a, [i]: true })); }} title="Pick the pass's dates (when the moon lines up), or keep the cheapest">Optimize</button>
              : <button disabled title={`Optimize or keep leg ${done + 1} first: each leg's dates follow from the ones before`}>Optimize</button>)
            : i < done
            ? <><span className="good" title={l.route ? 'Optimized' : 'Kept as it was'}>✓ {l.route ? 'optimized' : 'kept'}</span> <button className="link" onClick={() => { setLegSel(i); }} title="Change this leg (resets the legs after it)">change</button>
              {consist && cs.mode && !isLowThrust(cs.mode) && legBetween(i) && <> <button className="link" onClick={() => doRebalance(i)} title="Re-pick the crossing for the least propellant, keeping how the leg departs and arrives (resets the legs after it)">rebalance</button></>}</>
            : i === done ? <button className="primary" onClick={() => { setLegSel(i); if (legBetween(i)) optimize(i); }} title={legBetween(i) ? 'Optimize this leg next, or keep it as it is' : 'Inside one planet\'s system: nothing to optimize, keep it as it is'}>{legBetween(i) ? 'Optimize' : 'Next'}</button>
            : <button disabled title={`Optimize or keep leg ${done + 1} first: each leg's dates follow from the ones before`}>Optimize</button>}</td>
          <td>{name(l.from)}{flybyOf(l.route) ? passesOf(flybyOf(l.route)!).map((p, k) => <span key={k} className="flyby-text"> → {planetName(p)}</span>) : null} → {name(l.to)}</td>
          <td>{into ? <span><span className="live-tag">pass</span> <span className="muted">{into.dir === 'out' ? `onto the fall: leaves ${calendarDate(into.moonDay, epoch)}` : `burns at perigee onto the fall ${calendarDate(into.burnDay, epoch)}`}</span></span>
            : outOf ? <span><span className="live-tag">pass</span> <span className="muted">{outOf.dir === 'out' ? `burns at perigee ${calendarDate(outOf.burnDay, epoch)}, ${days(Math.round(outOf.tofD))} crossing` : `climbs the fall to the moon`}</span></span>
            : piecesOf(l.route) ? (() => { const pr = piecesOf(l.route)!; return <span title={(pr.arrival?.pieces ?? []).map(p => `${p.label}: ${p.dv_kms.toFixed(2)} km/s${p.thrust === 'low' ? ' (traction)' : p.thrust === 'none' ? (p.ext_kms ? ` (${p.ext_kms.toFixed(2)} km/s by the air)` : '') : ''}`).join('\n')}>
              {pr.drive && <><span className="live-tag">drive</span> <span className="muted">{driveWords(pr.drive)}</span> </>}
              {pr.departure && <><span className="live-tag">departure</span> <span className="muted">{pr.departure.name}</span> </>}
              {pr.crossing && <><span className="live-tag">{pr.crossing.id === 'rebalanced' ? 'rebalanced' : 'faster'}</span> <span className="muted">{pr.crossing.id === 'rebalanced' ? `leaves ${calendarDate(pr.crossing.departDay, epoch)}` : pr.crossing.name}</span> </>}
              {pr.arrival && <><span className="live-tag">cheaper</span> <span className="muted">{pr.arrival.name}</span></>}</span>; })()
            : flybyOf(l.route) ? <span><span className="live-tag">flybys</span> <span className="muted">{routeWords(flybyOf(l.route)!)}</span></span>
            : !l.plan.variant ? <span className="warn">no way to fly it</span> : l.plan.source === 'live'
            ? (() => { const flown = rows.find(x => x.leg === i && x.kind === 'departure')?.notes.find(n => n.startsWith('worked out live: '))?.slice(17), m = flown ?? l.plan.method; return <span title={[m, ...(l.plan.notes ?? [])].filter(Boolean).join('\n')}><span className="live-tag">live</span> <span className="muted">{m}</span></span>; })()
            : <span>{l.plan.variant}<span className="muted"> · stored edge</span></span>}
            {consist && optProps[li] && !outOf && <div className="muted small" title="The propellants this leg was optimized with: change them above, and Optimize again">optimized with {optProps[li].length ? optProps[li].map(abbr).join(', ') : 'nothing allowed'}</div>}</td>
          <td>{l.depart !== undefined ? when(l.depart) : '—'}</td>
          <td>{l.depart !== undefined ? days(Math.round(l.trip)) : '—'}</td>
          <td>{l.cost.dvKms.toFixed(2)}{!l.route && l.cost.departureKms !== undefined && l.cost.arrivalKms !== undefined ? <span className="muted small"> ({l.cost.departureKms.toFixed(2)} + {(() => { const mid = l.cost.dvKms - l.cost.departureKms! - l.cost.arrivalKms!; return mid > 0.005 ? `${mid.toFixed(2)} + ` : ''; })()}{l.cost.arrivalKms.toFixed(2)})</span> : null}</td>
          {fuel && <td>{l.cost.propT !== undefined ? fmtMass(l.cost.propT) : ''}{l.short ? <span className="bad"> · runs short</span> : null}</td>}
          <td>{(() => { const st = windowsByLeg[i]; if (into || outOf) return <span className="muted">on the moon's lineup</span>; return st
            ? <span title={`Δv over the next ${st.n} windows${l.route ? ', with the best moon pass at each end on each' : ''}:\n${st.dvs.map((d, k) => `${calendarDate(st.departs[k], epoch)}: ${d.toFixed(2)} km/s`).join('\n')}`}>
              median {st.median.toFixed(2)} <span className="muted small">({st.min.toFixed(2)}–{st.max.toFixed(2)})</span></span>
            : <span className="muted">{l.plan.kind === 'local' ? 'no windows' : '—'}</span>; })()}</td>
        </tr>
        {i === legSel && sel && !passSel && <tr className="lp-panel-row"><td colSpan={fuel ? 10 : 9}>
        <div className="lp-leg-head">
          <h3 className="lp-leg-title">Leg {legSel + 1}: {name(sel.from)}{flybyOf(sel.route) ? passesOf(flybyOf(sel.route)!).map(p => ` → ${planetName(p)}`).join('') : ''} → {name(sel.to)}</h3>
          {legSel <= done && <button onClick={() => optimize(legSel)} disabled={!!why || (search && !search.done)} title={why ?? 'Show the cheaper ways (moon tours, spirals, aerocaptures) and the faster ones, and search for moon flybys at either end'}>{search && !search.done ? 'Optimizing…' : search ? 'Optimize again' : 'Optimize'}</button>}
          {legSel === done && <button className="primary" onClick={() => commit(legSel, 'keep')} title="Keep this leg as it stands and go on to the next">Keep as is</button>}
          {consist && cs.mode && legSel <= done && between && !isLowThrust(cs.mode) && <button onClick={() => doRebalance(legSel)} title="Re-pick the crossing (when it leaves, how long it takes) for the least propellant, keeping how the leg departs and arrives: with an assist at the start or a different drive at the end, the cheapest split between the ends moves">Rebalance leg</button>}
          {rebalMsg && rebalMsg.leg === legSel && <span className="muted small">{rebalMsg.text}</span>}
          {legSel < done && sel.route && <button onClick={() => commit(legSel, undefined)} title="Back to the leg as the Planner first had it (resets the legs after it)">Back to direct</button>}
          {why && <span className="muted small">{why}.</span>}
          {legSel < done && done > legSel + 1 && <span className="warn small">Changing this leg resets {done > legSel + 2 ? `legs ${legSel + 2}–${done}: they'll` : `leg ${legSel + 2}: it'll`} need optimizing or keeping again.</span>}
        </div>
        {search && <div className="lp-options">
          <p className="muted small">{cs.mode && isLowThrust(cs.mode) ? 'No moon flybys on a low-thrust main drive' : cs.mode?.propellant && !legProps.includes(cs.mode.propellant) ? `No moon flybys: the main drive's ${abbr(cs.mode.propellant)} isn't allowed` : search.done ? 'Searched for moon flybys' : 'Searching for moon flybys…'}, leaving from {when(readyDay(rows, legSel))} on; compared with the leg as it stands.{search.done && !better.length && !(cs.mode && isLowThrust(cs.mode)) ? ' No flyby beat it.' : ''}</p>
          {consist && (() => { const own = rows.filter(x => x.leg === legSel && x.kind !== 'stay');
            const burnt = [...new Set(own.flatMap(x => Object.entries(x.propUsedBy ?? {}).filter(([, q]) => q > 0).map(([k]) => k)))].filter(p => !legProps.includes(p));
            return burnt.length ? <p className="warn small">The leg as it stands burns {burnt.map(abbr).join(' and ')}, which the optimizer wasn't allowed to use.</p> : null; })()}
          {departures.length > 0 && <>
            <p className="muted small"><strong>Departure:</strong> how the leg leaves {name(sel.from)}: an assist there throws the train, taking up to its Δv off the departure burn; the ship burns the rest.</p>
            <table className="lp-route lp-opts">
              <thead><tr><th>Departure</th><th>Needs</th><th title="At the start: the ship's own burn + what the assist throws">Δv at the start</th>{fuel && <th>Propellant</th>}<th>Change</th><th /></tr></thead>
              <tbody>{departures.map((x, j) => {
                const k = nFly + nCand + j, chosen = (cur.departure?.option ?? 'burn') === (x.d?.option ?? 'burn');
                return <tr key={x.d?.option ?? 'burn'} className={[k === optSel ? 'selected' : '', x.short ? 'runs-short' : ''].join(' ')} onClick={() => setOptSel(k === optSel ? undefined : k)} title={x.d?.note ?? 'The whole departure burn on the ship\'s own drive'}>
                  <td>{x.d ? x.d.name : 'Burn on the main drive'}{chosen ? <span className="muted small"> · as it stands</span> : null}</td>
                  <td>{x.d?.hypothetical ? <span className="warn">hypothetical: the voyage is draft-only</span> : consist ? (x.short ? <span className="bad">runs short</span> : <span className="good">can fly it</span>) : <span className="warn">needs an impulsive drive</span>}</td>
                  <td>{x.depOwn.toFixed(2)}{x.depExt > 0 ? <> + <span className="muted">{x.depExt.toFixed(2)} thrown</span></> : null}</td>
                  {fuel && <td>{propCell(x.prop, x.short, x.shortBy)}</td>}
                  <td>{change(x.prop, x.dv, false, sel.arrive !== undefined && x.arrive !== undefined ? x.arrive - sel.arrive : NaN, x.short)}</td>
                  <td>{k === optSel && !chosen && <button className="primary" onClick={e => { e.stopPropagation(); commit(legSel, { ...cur, departure: x.d, from: sel.from, to: sel.to }); }} title="Depart this way, keeping the rest of the leg">Replace</button>}</td>
                </tr>;
              })}</tbody>
            </table>
          </>}
          {better.length > 0 && <table className="lp-route lp-opts">
            <thead><tr><th>Route</th><th>Leaves</th><th>Arrives</th><th>Trip</th><th>Δv</th><th>Change</th><th /></tr></thead>
            <tbody>{better.map((o, k) => {
              const dDv = o.dvKms - sel.cost.dvKms, dT = sel.arrive !== undefined ? o.arriveDay - sel.arrive : NaN;
              return <tr key={k} className={k === optSel ? 'selected' : ''} onClick={() => setOptSel(k === optSel ? undefined : k)}>
                <td>{routeWords(o)}</td>
                <td>{when(o.departDay)}</td>
                <td>{when(o.arriveDay)}</td>
                <td>{days(o.arriveDay - o.departDay)}</td>
                <td>{o.dvKms.toFixed(2)}</td>
                <td><span className="good">{sign(dDv)} km/s</span> · {Number.isFinite(dT) ? <span className={dT > 0 ? 'warn' : 'good'}>{dT > 0 ? `${days(dT)} later` : `${days(-dT)} sooner`}</span> : ''}</td>
                <td>{k === optSel && <button className="primary" onClick={e => { e.stopPropagation(); commit(legSel, { ...o, from: sel.from, to: sel.to }); }} title="Put this route in the table in place of the leg">Replace</button>}</td>
              </tr>;
            })}</tbody>
          </table>}
          {cands.length > 0 && (() => {
            // The other ways to fly the leg, sorted by how they compare with the leg as it stands: better
            // (no worse on cost or time, better on one), cheaper (but later), faster (but dearer), and worse
            // (no better on either). Cost is propellant with a consist that flies both in full, else the
            // ship's own Δv.
            type Opt = { k: number; key: string; kind: Cand['kind']; name: React.ReactNode; title: string; needs: React.ReactNode; leaves?: number; arrives?: number; trip: React.ReactNode;
              dv: number; prop: number; short: boolean; shortBy: number; bad: boolean; dT: number; now?: boolean; orig: 'cheaper' | 'faster'; replace: () => void; replaceTitle: string };
            const needsCell = (x: Cand, fallback: string) => x.lack ? (x.lack.length ? <span className="bad">can't: {x.lack.join('; ')}</span> : x.short ? <span className="bad">runs short</span> : <span className="good">can fly it</span>) : <span className="warn">{fallback}</span>;
            const drives = (x: Cand) => consist && (x.route.drive || x.main) ? <span className="muted small"> · {x.route.drive ? driveWords(x.route.drive) : x.main ? `on ${modeLabel(x.main)}` : ''}</span> : null;
            const opts: Opt[] = cands.map((x, j): Opt => {
              const k = nFly + j, bad = !!x.lack?.length, dT = sel.arrive !== undefined && x.arrive !== undefined ? x.arrive - sel.arrive : NaN;
              const replace = () => commit(legSel, { ...x.route, from: sel.from, to: sel.to }), common = { k, key: x.key, kind: x.kind, dv: x.dv, prop: x.prop, short: x.short, shortBy: x.shortBy, bad, dT, replace };
              if (x.kind === 'arrival') { const o = x.o!; return { ...common, orig: 'cheaper',
                name: <>{o.name} <span className="muted small">· at the end {o.impulsiveKms.toFixed(2)}{o.tractionKms ? <> + <span className="spiral-text">{o.tractionKms.toFixed(2)}</span></> : null}</span>{drives(x)}</>,
                title: [...o.pieces.map(p => `${p.label}: ${p.thrust === 'none' ? (p.ext_kms ? `${p.ext_kms.toFixed(2)} km/s shed by the air, entering at ${p.entry_kms?.toFixed(1)} km/s${p.peak_g ? `, about ${p.peak_g.toFixed(1)} g` : ''}` : `${p.days} d`) : `${p.dv_kms.toFixed(2)} km/s ${p.thrust === 'low' ? 'on a traction drive' : 'on an impulsive drive'}${p.days ? `, ${p.days} d` : ''}`}`), `From: ${o.source}`].join('\n'),
                needs: needsCell(x, needsText(o)), leaves: sel.depart, arrives: x.arrive,
                trip: <>{sel.depart !== undefined && x.arrive !== undefined ? days(x.arrive - sel.depart) : '—'}{!consist && o.needs.traction ? <span className="muted small"> + spiral time</span> : null}</>,
                replaceTitle: bad ? 'Put this arrival in the table anyway: the voyage will show what the consist lacks' : 'Put this arrival in the table in place of the leg\'s' }; }
              if (x.kind === 'crossing') { const c = x.c!; return { ...common, orig: 'faster', now: c.id === 'now',
                name: <>{c.name}{drives(x)}</>, title: `Leaving ${c.departureKms.toFixed(2)} km/s, on the way ${c.transitKms.toFixed(2)}, arriving ${c.arrivalKms.toFixed(2)}${c.arrival ? ` (${c.arrival.name}, entering at ${c.arrival.needs.aeroshellKms?.toFixed(1)} km/s)` : ''}; arriving at ${c.vinfIn.toFixed(1)} km/s`,
                needs: needsCell(x, c.arrival ? needsText(c.arrival) : 'needs an impulsive drive'), leaves: x.depart, arrives: x.arrive, trip: x.arrive !== undefined && x.depart !== undefined ? days(x.arrive - x.depart) : '—',
                replaceTitle: 'Put this crossing in the table in place of the leg\'s' }; }
              const m = x.main!; return { ...common, orig: isLowThrust(m) ? 'cheaper' : 'faster',
                name: <>{isLowThrust(m) ? 'Spiral the whole way' : 'The leg as planned'}{drives(x)}</>, title: isLowThrust(m) ? `The whole leg on ${modeLabel(m)}: spiralling out of and into the planets' spaces, and the crossing between on the same drive` : `The leg as the Planner has it, its burns on ${modeLabel(m)}`,
                needs: needsCell(x, 'needs that drive'), leaves: x.depart, arrives: x.arrive, trip: x.arrive !== undefined && x.depart !== undefined ? days(x.arrive - x.depart) : '—',
                replaceTitle: 'Fly the leg on this drive' };
            });
            const verdict = (o: Opt): 'better' | 'cheaper' | 'faster' | 'worse' => {
              // With a consist, by the propellant each needs (burned, plus the shortfall where it runs short).
              const byProp = !!consist;
              const dc = byProp ? (o.prop + o.shortBy) - (baseProp + baseShortBy) : o.dv - baseDv, tol = byProp ? 0.05 : 0.005;
              const cb = dc < -tol, cw = dc > tol, ts = o.dT < -0.5, tl = o.dT > 0.5;
              if ((cb || ts) && !cw && !tl) return 'better';
              if ((cw || tl) && !cb && !ts) return 'worse';
              if (cb && tl) return 'cheaper';
              if (ts && cw) return 'faster';
              return o.orig;
            };
            const groups: { key: 'better' | 'cheaper' | 'faster' | 'worse'; head: string; text: string }[] = [
              { key: 'better', head: 'Better', text: 'cheaper and sooner than the leg as it stands, or one of them and no worse at the other' },
              { key: 'cheaper', head: 'Cheaper', text: 'less to spend, arriving later' },
              { key: 'faster', head: 'Faster', text: 'arriving sooner, for more to spend' },
              { key: 'worse', head: 'Worse', text: 'no cheaper and no sooner: shown so it\'s clear they were looked at' },
            ];
            return <>
              <p className="muted small">Other ways to fly the leg, each walked as the voyage would fly it and compared with the leg as it stands ({consist ? 'by the propellant it needs: what it burns, plus any shortfall' : 'by the ship\'s own Δv'}, and by when it arrives): arrivals from the surrogate models in place of the plain capture burn at {name(sel.to)} (typical figures, not this window's exactly), and crossings on fixed dates that don't wait for the window (leave now, and the cheapest by a few earlier dates{cands.some(x => x.c?.arrival) ? ', with aerocapture where a shell can take the faster entry' : ''}){consist ? ', and the leg itself on each other drive the allowed propellants leave' : ''}. Ways that differ only in their drives and burn the same propellants are shown only where none beats them on both cost and arrival.</p>
              {groups.map(gr => { const xs = opts.filter(o => verdict(o) === gr.key).sort((a, b) => (b.now ? 1 : 0) - (a.now ? 1 : 0));
                return xs.length > 0 && <Fragment key={gr.key}>
                  <p className="muted small"><strong>{gr.head}:</strong> {gr.text}.</p>
                  <table className="lp-route lp-opts">
                    <thead><tr><th>{gr.head}</th><th>Needs</th><th>Leaves</th><th>Arrives</th><th>Trip</th><th title="The ship's own Δv for the whole leg (an arrival's, at the end, beside its name: impulsive + traction in blue)">Δv</th>{fuel && <th>Propellant</th>}<th>Change</th><th /></tr></thead>
                    <tbody>{xs.map(o => <tr key={o.key} className={[o.k === optSel ? 'selected' : '', o.bad || o.short ? 'runs-short' : ''].join(' ')} onClick={() => setOptSel(o.k === optSel ? undefined : o.k)} title={o.title}>
                      <td>{o.name} <span className="muted small">· {o.kind === 'arrival' ? 'arrival' : 'crossing'}</span></td>
                      <td>{o.needs}</td>
                      <td>{o.leaves !== undefined ? when(o.leaves) : '—'}</td>
                      <td>{o.arrives !== undefined ? when(o.arrives) : '—'}</td>
                      <td>{o.trip}</td>
                      <td>{o.dv.toFixed(2)}</td>
                      {fuel && <td>{o.bad ? '—' : propCell(o.prop, o.short, o.shortBy)}</td>}
                      <td>{change(o.prop, o.dv, o.bad, o.dT, o.short)}</td>
                      <td>{o.k === optSel && <button className="primary" onClick={e => { e.stopPropagation(); o.replace(); }} title={o.replaceTitle}>Replace</button>}</td>
                    </tr>)}</tbody>
                  </table>
                </Fragment>; })}
            </>;
          })()}
        </div>}
        {shown && <CourseMap world={w} course={shown.course} flybys={shown.flybys} aero={shown.aero} tours={shown.tours} spirals={shown.spirals} costs={shown.costs} fuel={fuel && !opt && !candOpt} title={opt ? routeWords(opt).replace(/^./, c => c.toUpperCase()) : candOpt ? (candOpt.o?.name ?? candOpt.c?.name ?? (candOpt.main ? `On ${modeLabel(candOpt.main)}` : 'This leg')) : 'This leg'} />}
        </td></tr>}
        {legSel !== undefined && passSel && i === legSel + 1 && sel && passPanel()}
        {i < legRows.length - 1 && <tr className="lp-node"><td colSpan={cols}>{nodeCell(i + 1)}</td></tr>}</Fragment>; })}</tbody>
      </table>
      <p className="lp-totals"><strong>Voyage:</strong> Δv {km(r.totals.dvOwn + r.totals.dvExt)}{fuel ? <> · propellant {fmtMass(r.totals.propUsed)}</> : null} · <strong className="key-stat">{days(end - t0)}</strong> from setting out to the last arrival</p>
      {legSel === undefined && <p className="muted">{done < course.length - 1 ? `Next: leg ${done + 1}. Optimize it, or keep it as it is.` : 'Every leg is settled: on to the review, or change a leg (the legs after it reset).'} Click a leg to see it on the map.</p>}
      <p className="muted small">Legs are settled in order, each optimized or kept as it is, since each one's dates follow from the ones before; changing a settled leg resets the legs after it. Each leg as the voyage would fly it: the simplest course on the main drive, leaving at its next window, or the flyby route put in its place. Optimize shows the picked leg's cheaper ways to finish that the surrogate models cover (moon tours, spirals on a traction drive, aerocaptures, the lunar fall) and its faster crossings (leave now, or sooner for more Δv), each with what it needs, and searches it for moon flybys at either end (a big moon passed on the way out or in, lowering the burn there): regular, since moons go round in days. Planetary flybys are switched off, being irregular and long. A flyby route is tied to its dates, which is why a change resets the legs after it.</p>
    </>;
  }

  /**
   * The phase customizer: what happens at each stop and pass, between plotting the course and optimizing
   * its legs (the optimizer works on what's decided here). At the top, the consist: the movers, and a
   * shortcut for the first stop's orders (Deploy writes its cars, loads and fuel there). Then each stop,
   * with its orders (attach or detach a car, load or unload cargo), and each pass, a basic pass; between
   * them, the leg that gets there. An order is checked for what the hardware allows; whether the stop has
   * the cargo today is only a warning, since another voyage may bring it first.
   */
  function customizerView() {
    const isLanding = (id: Id) => { const k = w.nodes.find(n => n.id === id)?.kind; return k === 'surface' || k === 'atmosphere'; };
    const cat = g.catalog;
    const deployed = draft ? consistToSetup(cat, draft) : { setup: [], prep: [] };
    const anyFirst = (orders[SETUP]?.length ?? 0) + (orders[0]?.length ?? 0) > 0;
    const stale = !!draft && anyFirst && JSON.stringify([orders[SETUP] ?? [], orders[0] ?? []]) !== JSON.stringify([deployed.setup, deployed.prep]);
    const deploy = () => { if (draft) { setOrders(o => ({ ...o, [SETUP]: deployed.setup, 0: deployed.prep })); setOrdersOpen(o => ({ ...o, [SETUP]: true, 0: true })); } };
    // Today's stock, for the warnings: what a stop is asked for that it doesn't have now.
    const stockWalk = draft ? walkCourse(g, model, course, plan, consist, { mode: 'stock' }, 'planner-course', routes, ordersOn, repeatsOn).result : undefined;
    // A load short with today's stock is noted beside its order (and "will scrub" where a later leg
    // then runs short of that propellant), not in the stop's list.
    const scrubs = (stockWalk?.problems ?? []).filter(p => p.scrub);
    const lastK = course.length - 1;
    type Notes = Record<number, { own: Record<number, string>; mirror: Record<number, string> }>;
    const shortNotes: Notes = {}, refusalNotes: Notes = {}, refused: Notes = {};
    const scrubbed = new Set<Problem>();
    if (stockWalk && consist) {
      const sums: Record<number, { own: Record<number, { cargo: Id; got: number; want: number }>; mirror: Record<number, { cargo: Id; got: number; want: number }> }> = {};
      const fromOf = (k: number) => {
        const own = ordersToOpsFrom(g.catalog, consist, orders[k] ?? []).from;
        const mirror = repeatsOn && k === lastK && k > 0 ? ordersToOpsFrom(g.catalog, consist, orders[0] ?? []).from : [];
        return { own, mirror };
      };
      const froms: Record<number, ReturnType<typeof fromOf>> = {};
      // A stay op as the order it came from: the stop's own, or (at a closing stay) the prep's again.
      const orderOf = (stop: number, op: number) => {
        const f = (froms[stop] ??= fromOf(stop));
        const mir = op >= f.own.length;
        const i = mir ? f.mirror[op - f.own.length] : f.own[op];
        return i === undefined ? undefined : { mir, i };
      };
      for (const sh of stockWalk.shorts) {
        const o = orderOf(sh.stop, sh.op);
        if (!o) continue;
        if (sh.car) { ((refusalNotes[sh.stop] ??= { own: {}, mirror: {} })[o.mir ? 'mirror' : 'own'][o.i]) ??= 'none on offer here'; continue; }
        const at = ((sums[sh.stop] ??= { own: {}, mirror: {} })[o.mir ? 'mirror' : 'own'][o.i] ??= { cargo: sh.cargo, got: 0, want: 0 });
        at.got += sh.got; at.want += sh.want;
      }
      // What the walk refuses, where the order checker let it through.
      for (const r of stockWalk.refusals) {
        const o = orderOf(r.stop, r.op);
        const chk = o && (o.mir ? ordersRun.mirror[o.i] : ordersRun.checks[r.stop]?.[o.i]);
        if (!o || chk?.ok === false || chk?.warn) continue;
        refused[r.stop] ??= { own: {}, mirror: {} };
        refused[r.stop][o.mir ? 'mirror' : 'own'][o.i] ??= `today, ${r.why}`;
      }
      for (const [k, s] of Object.entries(sums)) {
        const note = (x: { cargo: Id; got: number }, mir: boolean) => {
          const stop = mir ? lastK + 1 : Number(k); // the mirror is the next run's prep: its legs come after the course's
          const sc = scrubs.filter(p => p.scrub!.propellant === x.cargo && (mir || p.scrub!.leg > stop));
          if (!mir) sc.forEach(p => scrubbed.add(p));
          const crew = g.catalog.cargo_types.find(c => c.id === x.cargo)?.class === 'crew';
          return `only ${Math.round(x.got * 10) / 10} ${crew ? 'people' : 't'} ${cargoLabel(g.catalog, x.cargo)} present${sc.length && !mir ? ' (will scrub)' : ''}`;
        };
        shortNotes[Number(k)] = {
          own: Object.fromEntries(Object.entries(s.own).map(([i, x]) => [i, note(x, false)])),
          mirror: Object.fromEntries(Object.entries(s.mirror).map(([i, x]) => [i, note(x, true)])),
        };
      }
      // A car none is offered of is a warning like a short load.
      for (const [k, n] of Object.entries(refusalNotes)) {
        const to = (shortNotes[Number(k)] ??= { own: {}, mirror: {} });
        for (const side of ['own', 'mirror'] as const) for (const [i, t] of Object.entries(n[side])) to[side][Number(i)] ??= t;
      }
    }
    // An order's notes: what the walk refuses (bad), else what today's stock is short of (warn).
    // (Nothing here blocks: the place may change before the voyage gets there.)
    const noteOf = (k: number, side: 'own' | 'mirror', i: number): { text: string; bad: boolean } | undefined => {
      const w = (side === 'mirror' ? ordersRun.mirror[i] : ordersRun.checks[k]?.[i])?.warn;
      const t = w ?? refused[k]?.[side][i] ?? shortNotes[k]?.[side][i];
      return t ? { text: t, bad: false } : undefined;
    };
    const noteSpan = (n?: { text: string; bad: boolean }) => (n ? <span className={n.bad ? 'bad' : 'warn'}> · {n.text}</span> : null);
    // A stop's orders folded to a line: on arrival, then before leaving.
    const summaryOf = (k: number, list: StopOrder[]) => (['start', 'end'] as const).map(h => {
      const own = list.map((o, j) => ({ o, j })).filter(x => atOf(x.o) === h);
      return own.length ? <span key={h}>{h === 'end' && list.some(o => atOf(o) === 'start') ? ' · ' : ''}{h === 'start' ? 'on arrival' : 'before leaving'}: {own.map(({ o, j }, n) => <span key={j}>{n ? '; ' : ''}{describeOrder(o, ordersRun.after[k])}{noteSpan(noteOf(k, 'own', j))}</span>)}</span> : null;
    });
    // The walk's refusals not tied to an order (a leg's hardware), shown with the stock warnings.
    const legRefusals = (stockWalk?.problems ?? []).filter(p => p.kind === 'hardware' && !p.op);
    const stock = (stockWalk?.problems ?? []).filter(p => (p.kind === 'cargo' || p.kind === 'fuel') && !p.short && !scrubbed.has(p));
    const stopOf = (msg: string): number => {
      if (/^setup /.test(msg)) return SETUP;
      const m = /^stay ([a-z0-9_]+)/.exec(msg);
      return m ? course.findIndex(id => id === m[1]) : -1;
    };
    const names = (t: string) => t.replace(/[a-z][a-z0-9_]*/g, id => (w.nodes.some(n => n.id === id) ? name(id) : id));
    const warnAt = (k: number) => stock.filter(p => stopOf(p.message) === k).map(p => names(p.message.replace(/^(setup )?stay [a-z0-9_]+: /, '')));
    const loose = stock.filter(p => stopOf(p.message) < 0);
    return <>
      <div className="lp-phase-head">
        <button onClick={() => setStage('course')}>← Back to the course plotter</button>
        <p className="order-title"><strong>Phase customizer</strong> <span className="muted">· {course.map((id, i) => passAt.includes(i) ? `${name(id)} (pass)` : name(id)).join(' → ')}</span></p>
        <label className="lp-flag" title={closes ? 'Run the course again and again, as a service several trains can run at once, each on its own windows: the closing stay back at the start is each next run\'s prep, and the legs are stored date-free (a crossing as a rule, a pass at each run\'s best lineup), each run working its own dates out' : 'A service ends where it starts: plot the course back to its first stop'}>
          <input type="checkbox" checked={repeatsOn} disabled={!closes} onChange={e => setRepeats(e.target.checked)} /> Repeat as a service</label>
        <button className="primary" onClick={() => setStage('route')} disabled={badOrders.length > 0} title={badOrders.length ? `Orders that can't be carried out: ${badOrders.map(b => `stop ${b.k + 1}: ${b.c.why}`).join('; ')}` : 'On to the leg optimizer: each leg of the course, flown the best ways it can'}>Next: leg optimizer →</button>
      </div>
      <div className="lp-consist">
        <p><strong>Consist</strong> <span className="muted">· {draft && cs.mover ? <>{cs.mover.name}{cs.count > 1 ? ` × ${cs.count}` : ''}, leaving the first stop with {consist?.cars.length ? `${consist.cars.length} car${consist.cars.length === 1 ? '' : 's'}` : 'no cars'}, Δv {cs.dvKms.toFixed(2)} km/s</> : 'none chosen: Δv only, on a high-thrust drive'}</span>{' '}
          <button onClick={() => setPicking(!picking)} aria-expanded={picking}>{draft ? 'Edit consist' : 'Choose consist'}</button>{' '}
        </p>
        <p className="muted small">The consist picker is a shortcut for the first stop's orders: it picks the movers, and Deploy attaches its cars in the setup and puts its loads and fuel in the prep. The train is what the orders make it.{draft && !anyFirst ? ' Not deployed yet (Edit consist, then Deploy): the train leaves the first stop bare, its tanks empty.' : stale ? ' The consist has changed since it was deployed, or the first stop\'s orders have: Edit consist and Redeploy to make them match.' : ''}</p>
        {picking && <ConsistPicker catalog={cat} value={draft} onChange={setDraft} onClose={() => setPicking(false)}
          deploy={{ label: `${anyFirst ? 'Redeploy' : 'Deploy'} to first stop`, primary: stale || !anyFirst, onClick: deploy, title: "Write the consist as the first stop's orders, replacing what is there: its cars attached in the setup, its loads and fuel in the prep" }} />}
      </div>
      {(loose.length > 0 || legRefusals.length > 0) && <ul className="lp-problems">{legRefusals.map((p, i) => <li key={`h${i}`} className="bad">can't: {names(p.message)}</li>)}{loose.map((p, i) => <li key={i} className="warn">{p.message}</li>)}</ul>}
      <ol className="lp-stops">
        {course.length > 0 && (() => { const list = orders[SETUP] ?? [], open = !!ordersOpen[SETUP];
          return <li className="lp-stop lp-stop-setup">
            <span className="cs-mark m-orbit" aria-hidden />
            <span className="lp-stop-name">Setup · {name(course[0])}</span>
            <span className="muted small">once, before the first run: attaching the cars</span>
            <button className="link" onClick={() => setOrdersOpen(o => ({ ...o, [SETUP]: !open }))} aria-expanded={open}>{open ? 'done' : 'set orders'}</button>
            {!open && list.length > 0 && <div className="lp-order-sum small">{summaryOf(SETUP, list)}{ordersRun.checks[SETUP]?.some(c => !c.ok) ? <span className="bad"> · some can't be carried out</span> : null}</div>}
            {warnAt(SETUP).length > 0 && <ul className="lp-order-warn small">{warnAt(SETUP).map((m, j) => <li key={j} className="warn">not ready yet: {m}</li>)}</ul>}
            {open && ordersPanel(SETUP, j => noteOf(SETUP, 'own', j))}
          </li>; })()}
        {course.map((id, i) => { const pass = passAt.includes(i), kind = pass ? 'pass' : isLanding(id) ? 'landing' : 'orbit';
          const list = orders[i] ?? [], open = !!ordersOpen[i] && !pass, warns = pass ? [] : warnAt(i);
          const closing = repeatsOn && i === course.length - 1;
          return <Fragment key={i}>
            {i > 0 && <li className="lp-between muted small" aria-hidden><span className="lp-between-line" /> leg {i}: {name(course[i - 1])} → {name(id)}</li>}
            <li className={`lp-stop lp-stop-${kind}`}>
              <span className={`cs-mark m-${kind}`} aria-hidden />
              <span className="lp-stop-name">{i === 0 ? 'Prep ·' : `${i + 1}.`} {name(id)}</span>
              <span className="muted small">{pass ? 'basic pass: not stopped at, burning there' : i === 0 ? (repeatsOn ? 'each run: loading and fuelling (the closing stay does it again for the next run)' : 'loading and fuelling, before setting out') : closing ? 'closing stay: the next run\'s prep' : i === course.length - 1 ? 'parking here: the train parks at the end, so clean up here (unload, leave cars at a station)' : 'stop: stay 0 d'}</span>
              {pass ? <button className="link" disabled title="Nothing to order at a pass yet">set orders</button>
                : <button className="link" onClick={() => setOrdersOpen(o => ({ ...o, [i]: !open }))} aria-expanded={open}>{open ? 'done' : 'set orders'}</button>}
              {!open && list.length > 0 && <div className="lp-order-sum small">{summaryOf(i, list)}{ordersRun.checks[i]?.some(c => !c.ok) ? <span className="bad"> · some can't be carried out</span> : null}</div>}
              {warns.length > 0 && <ul className="lp-order-warn small">{warns.map((m, j) => <li key={j} className="warn">not ready yet: {m}</li>)}</ul>}
              {open && ordersPanel(i, j => noteOf(i, 'own', j))}
              {closing && !open && (orders[0]?.length ?? 0) > 0 && <div className="lp-order-sum lp-mirror small">before leaving, the prep's, for the next run: {(orders[0] ?? []).map((o, j) => <span key={j} className={ordersRun.mirror[j]?.ok === false ? 'bad' : ''}>{j ? '; ' : ''}{describeOrder(o)}{ordersRun.mirror[j]?.ok === false ? ` (can't: ${ordersRun.mirror[j].why})` : ''}{noteSpan(noteOf(i, 'mirror', j))}</span>)}</div>}
            </li>
          </Fragment>; })}
        {!repeatsOn && course.length > 1 && draft && parkingView()}
      </ol>
      <p className="muted small">Each stay has two halves, on arrival and before leaving, run in that order, each in the order queued: unloads and detaches go on arrival and loads and attaches before leaving, unless moved (↑ ↓). On a repeating course the prep and the closing stay are one stay split across the runs: the prep's arrival half is the closing stay's, and the closing stay's leaving half is the prep's, shown in both. Solid cargo moves with its car: attach a car loaded (it comes off the station that way) and detach it loaded; only a station's shunter moves it between cars. Load and unload are for fluids (by hose), crew, and the movers' hold (the mover is held on a station coupler of its size while the hold is swapped). Orders are refused only for what the train itself can't do: no room for a load, no free coupler that fits, solid cargo into or out of a car. What the place lacks today never refuses an order, since places change before the train gets there: no station to pull a car off or leave one at, nothing there to load away from a station (only a fluid the place holds, or loose ore for a scoop), not enough cargo or no car on offer. Those are warnings beside the order.</p>
    </>;
  }

  /** An order in words, with the car's type where it names one. */
  function describeOrder(o: StopOrder, st?: TrainState): string {
    const cat = g.catalog;
    const typeName = (id: Id) => carTypeOf(cat, id)?.name ?? id;
    const carName = (as: string) => {
      if (as === 'tanks') return 'the tanks';
      if (as === 'hold') return 'the hold';
      const type = Object.values(orders).flat().find((x): x is Extract<StopOrder, { op: 'attach' }> => x.op === 'attach' && x.as === as)?.car ?? st?.cars.find(c => c.as === as)?.type;
      return type ? `${typeName(type)} (${as})` : as;
    };
    const q = (cargo: Id, qty: number) => `${Math.round(qty * 10) / 10} ${cat.cargo_types.find(k => k.id === cargo)?.class === 'crew' ? 'people' : 't'} ${cargoLabel(cat, cargo)}`;
    if (o.op === 'attach') return `attach ${typeName(o.car)} (${o.as})${o.cargo && (o.qty ?? 0) > 0 ? ` with ${q(o.cargo, o.qty!)}` : ''}`;
    if (o.op === 'detach') return `detach ${carName(o.car)}`;
    if (o.op === 'load') return `load ${q(o.cargo, o.qty)} into ${carName(o.into)}`;
    return `unload ${q(o.cargo, o.qty)} from ${carName(o.from)}`;
  }

  /** A stop's orders, opened: each with whether it can be carried out, and a row to queue another. */
  function ordersPanel(k: number, noteOf: (i: number) => { text: string; bad: boolean } | undefined = () => undefined) {
    const cat = g.catalog, list = orders[k] ?? [], checks = ordersRun.checks[k] ?? [];
    const st = ordersRun.after[k] ?? emptyTrain();
    const mover = draft && cat.mover_classes.find(m => m.id === draft.mover);
    const f = form?.k === k ? form : { k, op: 'attach' as StopOrder['op'] };
    const set = (x: Partial<typeof f>) => setForm({ ...f, ...x });
    const typeName = (id: Id) => carTypeOf(cat, id)?.name ?? id;
    const places = [...(mover ? [{ id: 'tanks', label: 'the tanks' }] : []), ...(mover?.hold ? [{ id: 'hold', label: 'the hold' }] : []), ...st.cars.filter(c => carTypeOf(cat, c.type)?.kind !== 'mover').map(c => ({ id: c.as, label: `${typeName(c.type)} (${c.as})` }))];
    const room = (place: string, cargo: Id) => (draft ? roomFor(cat, draft, st, place, cargo) : { room: 0, why: 'no consist' });
    const contentsOf = (place: string): Record<Id, number> => place === 'hold' ? st.hold : st.cars.find(c => c.as === place)?.contents ?? {};
    // What the new order would be, and whether the train allows it.
    let order: StopOrder | undefined;
    if (f.op === 'attach' && f.car) order = { op: 'attach', car: f.car, as: nextHandle(orders), ...(f.cargo && (f.qty ?? 0) > 0 ? { cargo: f.cargo, qty: f.qty } : {}) };
    else if (f.op === 'detach' && f.place) order = { op: 'detach', car: f.place };
    else if ((f.op === 'load' || f.op === 'unload') && f.place && f.cargo && (f.qty ?? 0) > 0) order = f.op === 'load' ? { op: 'load', into: f.place, cargo: f.cargo, qty: f.qty! } : { op: 'unload', from: f.place, cargo: f.cargo, qty: f.qty! };
    const trial = order && draft ? applyOrder(cat, draft, { cars: st.cars.map(c => ({ ...c, contents: { ...c.contents } })), tanks: { ...st.tanks }, hold: { ...st.hold } }, order, course[Math.max(0, k)], hasStation) : undefined;
    // The stay's two halves. On a repeating course the prep and the closing stay are one stay split across
    // the runs: the prep's arrival half is the closing stay's (shown, not edited there), and the closing
    // stay's leaving half is the prep's.
    const last = course.length - 1;
    const lockStart = repeatsOn && k === 0 && last > 0, lockEnd = repeatsOn && k === last && k > 0;
    const halfFor = (o: StopOrder): 'start' | 'end' => { const h = atOf(o); return h === 'start' && lockStart ? 'end' : h === 'end' && lockEnd ? 'start' : h; };
    const add = () => { if (!order || !trial?.ok) return; const at = halfFor(order); setOrders(o => ({ ...o, [k]: [...(o[k] ?? []), at === atOf({ ...order!, at: undefined }) ? order! : { ...order!, at }] })); setForm({ k, op: f.op }); };
    const move = (i: number, at: 'start' | 'end') => setOrders(o => ({ ...o, [k]: (o[k] ?? []).map((x, j) => j === i ? { ...x, at } : x) }));
    const remove = (i: number) => setOrders(o => ({ ...o, [k]: (o[k] ?? []).filter((_, j) => j !== i) }));
    const carChoices = [...cat.car_types, ...cat.mover_classes.filter(m => m.coupler).map(m => craftType(cat, m.id)!)];
    // Solid cargo moves with its car (attach it loaded, detach it loaded), so a car's load and unload
    // orders are for fluids and crew; a hold, the movers' or a docked craft's, takes anything.
    const withCar = (place: string, cargo: Id) => { const c = st.cars.find(x => x.as === place); return !!c && !!draft && movesWithCar(cat, c.type, cargo, { consist: draft, cars: st.cars.map(x => x.type) }); };
    const choicesFor = (place: string, op = f.op) => (op === 'load' ? cat.cargo_types.filter(c => !room(place, c.id).why) : Object.keys(contentsOf(place)).map(id => cat.cargo_types.find(c => c.id === id)!).filter(Boolean))
      .filter(c => !withCar(place, c.id));
    // What an attached car can come with: anything it holds (it comes off the station loaded).
    const attachType = f.op === 'attach' && f.car ? carTypeOf(cat, f.car) : undefined;
    const attachCargo = attachType && attachType.kind !== 'mover' ? cat.cargo_types.filter(c => holdsCargo(attachType, c.id, cat)) : [];
    const attachCap = (c?: Id) => !attachType || !c ? 0 : cat.cargo_types.find(x => x.id === c)?.class === 'crew' ? attachType.capacity_persons ?? 0 : attachType.capacity_t ?? 0;
    const cargoChoices = f.place ? choicesFor(f.place) : [];
    const fullQty = (place: string, c: Id) => Math.round((f.op === 'load' ? room(place, c).room : contentsOf(place)[c] ?? 0) * 10) / 10;
    // A place with only one cargo it can take (a tender, a tank) or hold has no choice to make: set it.
    const pickPlace = (place?: string) => { const only = place ? choicesFor(place) : []; set(only.length === 1 ? { place, cargo: only[0].id, qty: fullQty(place!, only[0].id) } : { place, cargo: undefined, qty: undefined }); };
    const maxQty = f.place && f.cargo ? (f.op === 'load' ? room(f.place, f.cargo).room : contentsOf(f.place)[f.cargo] ?? 0) : 0;
    if (!draft) return <div className="lp-orders muted small">Choose a consist first: orders need a train to act on.</div>;
    return <div className="lp-orders">
      {(['start', 'end'] as const).map(h => {
        const own = list.map((o, i) => ({ o, i })).filter(x => atOf(x.o) === h);
        const locked = h === 'start' ? lockStart : lockEnd;
        const other = h === 'start' ? 'end' : 'start', otherLocked = h === 'start' ? lockEnd : lockStart;
        return <Fragment key={h}>
          {h === 'end' && <hr className="lp-half-line" />}
          <div className="lp-half">
            <div className="lp-half-label small">{h === 'start' ? 'On arrival' : 'Before leaving'}{locked ? <span className="muted"> · {h === 'start' ? 'the closing stay\'s, from the previous run (the setup, the first time)' : 'the prep\'s, for the next run'}</span> : null}</div>
            {locked && <ol className="lp-order-list lp-mirror">{(orders[h === 'start' ? last : 0] ?? []).map((o, j) => <li key={j} className={h === 'end' && ordersRun.mirror[j]?.ok === false ? 'bad' : ''}>{describeOrder(o)}{h === 'end' && ordersRun.mirror[j]?.ok === false ? <span> · can't: {ordersRun.mirror[j].why}</span> : null}</li>)}</ol>}
            {own.length > 0 && <ol className="lp-order-list">{own.map(({ o, i }) => <li key={i} className={checks[i]?.ok === false ? 'bad' : ''}>
              {describeOrder(o, st)}{checks[i]?.ok === false ? <span> · can't: {checks[i].why}</span> : null}{(n => (n ? <span className={n.bad ? 'bad' : 'warn'}> · {n.text}</span> : null))(noteOf(i))}
              {' '}{!otherLocked && <button className="link" onClick={() => move(i, other)} title={other === 'end' ? 'Do this before leaving instead' : 'Do this on arrival instead'}>{other === 'end' ? '↓ before leaving' : '↑ on arrival'}</button>}
              {' '}<button className="link" onClick={() => remove(i)} title="Remove this order">remove</button></li>)}</ol>}
            {!locked && !own.length && <p className="muted small">Nothing.</p>}
          </div>
        </Fragment>; })}
      <div className="lp-order-add small">
        <select value={f.op} onChange={e => setForm({ k, op: e.target.value as StopOrder['op'] })}>
          <option value="attach">Attach car</option><option value="detach">Detach car</option>
          <option value="load">Load cargo</option><option value="unload">Unload cargo</option>
        </select>{' '}
        {f.op === 'attach' && <select value={f.car ?? ''} onChange={e => { const id = e.target.value || undefined; const t = id ? carTypeOf(cat, id) : undefined; const ks = t && t.kind !== 'mover' ? cat.cargo_types.filter(c => holdsCargo(t, c.id, cat)) : []; set({ car: id, cargo: ks.length === 1 ? ks[0].id : undefined, qty: 0 }); }}>
          <option value="">car…</option>
          {carChoices.map(t => { const c = applyOrder(cat, draft, { cars: st.cars.map(c => ({ ...c, contents: { ...c.contents } })), tanks: {}, hold: {} }, { op: 'attach', car: t.id, as: '__new' }, course[Math.max(0, k)], hasStation);
            return <option key={t.id} value={t.id} disabled={!c.ok}>{t.name ?? t.id}{c.ok ? '' : ' (no coupler free)'}</option>; })}
        </select>}
        {f.op === 'attach' && attachCargo.length > 0 && <>{' '}<span className="muted">with</span>{' '}
          {attachCargo.length === 1 ? <span className="locked" title="The only cargo this car takes">{cargoLabel(cat, attachCargo[0].id)}</span>
            : <select value={f.cargo ?? ''} onChange={e => set({ cargo: e.target.value || undefined, qty: e.target.value ? attachCap(e.target.value) : 0 })}>
              <option value="">nothing (empty)</option>
              {attachCargo.map(c => <option key={c.id} value={c.id}>{c.name ?? c.id}</option>)}
            </select>}
          {f.cargo && <>{' '}<input type="number" className="qty" min={0} max={attachCap(f.cargo)} step="any" value={f.qty ?? 0} onChange={e => set({ qty: Math.max(0, Number(e.target.value) || 0) })} /> <span className="muted">of {attachCap(f.cargo)}{cat.cargo_types.find(c => c.id === f.cargo)?.class === 'crew' ? ' people' : ' t'}</span> <button className="link" onClick={() => set({ qty: attachCap(f.cargo) })}>fill</button></>}
        </>}
        {f.op === 'detach' && <select value={f.place ?? ''} onChange={e => set({ place: e.target.value || undefined })}>
          <option value="">car…</option>
          {st.cars.map(c => <option key={c.as} value={c.as}>{typeName(c.type)} ({c.as}){Object.keys(c.contents).length ? ` (with ${Object.entries(c.contents).map(([k, q]) => `${Math.round(q * 10) / 10} ${cargoLabel(cat, k)}`).join(', ')})` : ''}</option>)}
        </select>}
        {(f.op === 'load' || f.op === 'unload') && <>
          <select value={f.place ?? ''} onChange={e => pickPlace(e.target.value || undefined)}>
            <option value="">{f.op === 'load' ? 'into…' : 'from…'}</option>
            {places.filter(p => f.op === 'load' ? choicesFor(p.id).length > 0 : p.id !== 'tanks' && choicesFor(p.id).length > 0).map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>{' '}
          {f.place && f.op === 'load' && !cargoChoices.length ? <span className="muted">nothing fits there</span>
            : f.place && cargoChoices.length === 1 && f.cargo === cargoChoices[0].id ? <span className="locked" title="The only cargo this place takes">{cargoLabel(cat, cargoChoices[0].id)}</span>
            : f.place && <select value={f.cargo ?? ''} onChange={e => { const c = e.target.value || undefined; set({ cargo: c, qty: c ? fullQty(f.place!, c) : undefined }); }}>
            <option value="">cargo…</option>
            {cargoChoices.map(c => <option key={c.id} value={c.id}>{c.name ?? c.id}</option>)}
          </select>}{' '}
          {f.cargo && <><input type="number" className="qty" min={0} step="any" value={f.qty ?? ''} onChange={e => set({ qty: Number(e.target.value) })} /> <span className="muted">of {Math.round(maxQty * 10) / 10}{cat.cargo_types.find(c => c.id === f.cargo)?.class === 'crew' ? ' people' : ' t'}</span></>}
        </>}{' '}
        <button onClick={add} disabled={!trial?.ok} title={trial && !trial.ok ? trial.why : 'Queue this order'}>Add</button>
        {trial && !trial.ok && <span className="bad"> {trial.why}</span>}
      </div>
    </div>;
  }

  /** The parking orders as they stand: those set, or everything; offered cars only those still in the train. */
  function parkingNow(): ParkingOrders | undefined {
    if (!draft) return undefined;
    const end = ordersRun.after[course.length - 1] ?? emptyTrain();
    const full = fullParking(g.catalog, draft, end);
    if (!parking) return full;
    return { offers: { cargo: parking.offers.cargo, cars: parking.offers.cars.filter(h => end.cars.some(c => c.as === h)) }, accepts: parking.accepts };
  }

  /**
   * Parking, after the last stop of a course that doesn't repeat: the orders of the park the train
   * becomes when the voyage closes. Everything is offered and accepted to start with, written out;
   * cancel what isn't wanted, or add it back.
   */
  function parkingView() {
    const cat = g.catalog, end = ordersRun.after[course.length - 1] ?? emptyTrain();
    const full = fullParking(cat, draft!, end), now = parkingNow()!;
    const typeName = (id: Id) => carTypeOf(cat, id)?.name ?? id;
    const carLabel = (h: string) => { const c = end.cars.find(x => x.as === h); return c ? `${typeName(c.type)} (${h})` : h; };
    type Row = { side: 'offers' | 'accepts'; what: 'cargo' | 'cars'; label: string; name: (id: Id) => string };
    const rows: Row[] = [
      { side: 'offers', what: 'cargo', label: 'Offers cargo', name: id => cargoLabel(cat, id) },
      { side: 'offers', what: 'cars', label: 'Offers cars', name: carLabel },
      { side: 'accepts', what: 'cargo', label: 'Accepts cargo', name: id => cargoLabel(cat, id) },
      { side: 'accepts', what: 'cars', label: 'Accepts cars', name: typeName },
    ];
    // Offered cargo is by amount ("all" to start with); the other rows are lists.
    const ids = (p: ParkingOrders, r: Row): Id[] => { const v = p[r.side][r.what]; return Array.isArray(v) ? v : Object.keys(v); };
    const amounts = now.offers.cargo;
    const put = (r: Row, list: Id[]) => setParking({ ...now, [r.side]: { ...now[r.side], [r.what]: r.side === 'offers' && r.what === 'cargo' ? Object.fromEntries(list.map(k => [k, amounts[k] ?? 'all'])) : list } });
    const setAmount = (k: Id, q: number | 'all') => setParking({ ...now, offers: { ...now.offers, cargo: { ...amounts, [k]: q } } });
    const isFull = (r: Row) => ids(full, r).every(id => ids(now, r).includes(id)) && (r.what !== 'cargo' || r.side !== 'offers' || Object.values(amounts).every(q => q === 'all'));
    const summary = rows.map(r => `${r.label.toLowerCase()}: ${isFull(r) ? (ids(full, r).length ? 'everything' : 'none to give') : ids(now, r).length ? `${ids(now, r).length} of ${ids(full, r).length}${r.side === 'offers' && r.what === 'cargo' && Object.values(amounts).some(q => q !== 'all') ? ', some limited' : ''}` : 'nothing'}`).join(' · ');
    return <li className="lp-stop lp-stop-park">
      <span className="cs-mark m-orbit" aria-hidden />
      <span className="lp-stop-name">Parking · {name(course[course.length - 1])}</span>
      <span className="muted small">when the voyage closes, the train parks here: what its park offers to your trains, and takes from them</span>
      <button className="link" onClick={() => setParkingOpen(!parkingOpen)} aria-expanded={parkingOpen}>{parkingOpen ? 'done' : 'set orders'}</button>
      {!parkingOpen && <div className="lp-order-sum small">{summary}</div>}
      {parkingOpen && <div className="lp-parking small">
        {rows.map(r => { const have = ids(now, r), back = ids(full, r).filter(id => !have.includes(id)), amt = r.side === 'offers' && r.what === 'cargo';
          return <div key={r.label} className="lp-park-row">
            <span className="lp-park-label">{r.label}</span>{' '}
            {have.length ? have.map(id => <span key={id} className="chip lp-park-chip">{r.name(id)}{amt && <>{' '}<input className="lp-park-amt" type="number" min={0} step="any" placeholder="all" title={'How much to offer (t, or people): empty is all of it'} value={amounts[id] === 'all' ? '' : amounts[id]} onChange={e => setAmount(id, e.target.value === '' ? 'all' : Math.max(0, Number(e.target.value) || 0))} /></>} <button className="link" onClick={() => put(r, have.filter(x => x !== id))} title="Cancel this order">×</button></span>)
              : <span className="muted">{ids(full, r).length ? 'nothing' : 'none to give'}</span>}{' '}
            {have.length > 1 && <button className="link" onClick={() => put(r, [])} title="Cancel all of these">cancel all</button>}{' '}
            {back.length > 0 && <select value="" onChange={e => e.target.value && put(r, ids(full, r).filter(id => have.includes(id) || id === e.target.value))}>
              <option value="">add back…</option>
              {back.map(id => <option key={id} value={id}>{r.name(id)}</option>)}
            </select>}
          </div>; })}
        {parking && <button className="link" onClick={() => setParking(undefined)}>reset to everything</button>}
      </div>}
    </li>;
  }

  function phaseView() {
    if (!walked) return null;
    const r = walked.result;
    const fuel = !!consist;
    // The setup is the consist made up at the first stop; mission time counts from the first departure.
    const rows = r.rows;
    const open = rows.findIndex(x => x.prep);
    const t0 = rows.find((x, k) => k > open && x.kind !== 'stay')?.day ?? rows[0]?.day ?? now;
    const last = rows[rows.length - 1];
    const end = last ? last.day + last.durationD : t0;
    const short = rows.find(x => x.short || x.scrub);
    // A pseudovoyage has nothing to check: the Planner says so once, above, rather than as a problem.
    const problems = r.problems.filter(p => fuel || !p.message.startsWith('a pseudovoyage'));
    // The walk labels phases by place id ("stay leo"); the Planner shows names.
    const placeNames = (label: string) => label.replace(/[a-z][a-z0-9_]*/g, id => (w.nodes.some(n => n.id === id) ? name(id) : id));
    return <>
      <div className="lp-phase-head">
        <button onClick={() => setStage('route')}>← Back to the leg optimizer</button>
        <p className="order-title"><strong>Review</strong> <span className="muted">· {course.map(name).join(' → ')} · each leg as the leg optimizer left it{consist && cs.mover ? ` · ${cs.mover.name}${cs.count > 1 ? ` × ${cs.count}` : ''}` : ' · no consist: Δv only'}</span></p>
        <label className="lp-flag" title="Best case: every load and refuel gets what it asks for, as if every station had it; only the hardware can fail. Today's stock: what the stations hold now, and a burn short of fuel scrubs and waits.">Walk with{' '}
          <select value={flags.mode} onChange={e => setFlags({ ...flags, mode: e.target.value as WalkFlags['mode'] })} disabled={!fuel}>
            <option value="hardware">best case</option><option value="stock">today's stock</option>
          </select></label>
      </div>
      <Timeline rows={rows} selected={pickedRow} onSelect={pickRow} />
      <StatesView w={r} t0={t0} now={now} epoch={epoch} realMode={realMode} setRealMode={setRealMode} abbr={id => cargoLabel(g.catalog, id)} catalog={g.catalog} selected={pickedRow} onSelect={setPickedRow} />
      <p><strong>Total:</strong> Δv {km(r.totals.dvOwn + r.totals.dvExt)}{fuel ? <> · propellant {fmtMass(r.totals.propUsed)}</> : null} · arrives {when(end)}, <strong className="key-stat">{days(end - t0)}</strong> after setting out{short ? <span className="bad"> · {short.scrub ? 'scrubs' : 'runs out of propellant'} at "{placeNames(short.label)}"</span> : null}</p>
      {problems.length > 0 && <ul className="lp-problems">{problems.map((p, i) => <li key={i} className={p.kind === 'hardware' ? 'bad' : 'warn'}>{p.message}</li>)}</ul>}
      {r.advisories.length > 0 && <ul className="lp-problems">{r.advisories.map((a, i) => <li key={i} className="muted">{a}</li>)}</ul>}
      {(() => { const x = expanded(rows, legCosts(rows, course.length - 1, fuel)); return <CourseMap world={w} course={x.course} flybys={x.flybys} aero={x.aero} tours={x.tours} spirals={x.spirals} costs={x.costs} fuel={fuel} />; })()}
      {dev && devSimView()}
      <p className="muted small">The same walk Voyages checks a voyage with, run on this course as the draft voyage Send to Voyages would make: the consist made up and fuelled as chosen at the first stop, then each leg the simplest course on the main drive, leaving at its next window; nothing loaded or unloaded on the way, no refuelling.{flags.mode === 'hardware' ? ' Best case: every load and refuel at the start gets what it asks for.' : ' With today\'s stock at the first stop.'}{fuel ? '' : ' No consist: Δv only, on a high-thrust drive.'}</p>
    </>;
  }

  /**
   * The course so far, read-only: a chevron per stop, in order, marked by what happens there: an orbit
   * (L-points and close approaches too), a pass, or a landing (a surface, or a float zone); and the stop
   * picked but not yet confirmed, faded at the end.
   */
  function courseStepper() {
    const kindOf = (id: Id, i: number): 'orbit' | 'pass' | 'landing' => {
      if (passAt.includes(i)) return 'pass';
      const k = w.nodes.find(n => n.id === id)?.kind;
      return k === 'surface' || k === 'atmosphere' ? 'landing' : 'orbit';
    };
    const WORD = { orbit: 'orbit', pass: 'pass: not stopped at, burning there', landing: 'landing' } as const;
    const steps = course.map((id, i) => ({ id, kind: kindOf(id, i), pending: false }));
    if (pick && nodeOfPick(pick) !== last) steps.push({ id: nodeOfPick(pick), kind: isPassId(pick) ? 'pass' : kindOf(pick, -1), pending: true });
    if (!steps.length) return <div className="course-stepper empty muted small">The course appears here, stop by stop, as you confirm it.</div>;
    return <div className="course-stepper" aria-label="The course so far">
      {steps.map((st, i) => <span key={i} className={`cs-step cs-${st.kind}${st.pending ? ' pending' : ''}${i === 0 ? ' first' : ''}`}
        title={`${i + 1}. ${name(st.id)}: ${WORD[st.kind]}${st.pending ? ' (picked, not yet confirmed)' : ''}`}>
        <span className={`cs-mark m-${st.kind}`} aria-hidden /> {name(st.id)}</span>)}
      <span className="cs-key muted small">{(['orbit', 'pass', 'landing'] as const).map(k => <span key={k}><span className={`cs-mark m-${k}`} aria-hidden /> {k}</span>)}</span>
    </div>;
  }

  function courseSummary() {
    if (course.length === 0) return <div className="lp-summary muted">Confirm a first stop, then the next: each leg's cost appears here.</div>;
    return <div className="lp-summary">
      {(courseProblems.length > 0 || (afterPass && !afterPass.ok)) && <p className="warn small lp-invalid">{afterPass && !afterPass.ok ? `Can't go to ${pickName(pick!)} after the pass: ${afterPass.text}. ` : ''}{courseProblems.length ? `Course invalid: ${courseProblems.join('; ')}.` : ''}</p>}
      {legs.length > 0 && <table className="lp-legs">
        <thead><tr><th>Leg</th><th>Way</th><th>Δv</th><th>Trip</th><th>Window</th></tr></thead>
        <tbody>{legs.map((l, i) => <tr key={i}>
          <td>{name(l.from)} → {name(l.to)}{passAt.includes(i + 1) ? <div className="muted small">into the pass: flown with the next leg as one, worked out in the leg optimizer</div> : null}</td>
          {l.variant ? <>
            {l.source === 'live'
              ? <td title={[l.method, ...(l.notes ?? [])].filter(Boolean).join('\n')}><span className="live-tag">live</span> <span className="muted">{l.method}</span>{l.notes?.length ? <div className="muted small">{l.notes.join('; ')}</div> : null}</td>
              : <td>{l.variant}{l.thrust === 'low' ? <span className="muted"> · low thrust</span> : null}{l.options > 1 ? <span className="muted"> · {l.options - 1} other way{l.options > 2 ? 's' : ''}</span> : null}
                {<div className="muted small">stored edge{l.notes?.length ? ` (${l.notes[0].replace(/^stored: /, '')})` : ''}</div>}</td>}
            <td>{km(l.dvKms)}{l.aerocaptureKms > 0 ? <span className="muted"> ({km(l.aerocaptureKms)} by aerocapture)</span> : null}</td>
            <td>{Number.isFinite(l.tripDays) ? days(l.tripDays) : '—'}</td>
            <td>{l.windowPeriodD ? <>every {days(l.windowPeriodD)} · next best {when(l.nextOptimum!)}</> : <span className="muted">always open</span>}</td>
          </> : <td colSpan={4} className="warn">{l.edge ? 'no way to fly it under power' : `not modelled${l.notes?.length ? `: ${l.notes[0].replace(/^stored: /, '')}` : ''}, and no stored leg`}</td>}
        </tr>)}</tbody>
      </table>}
      {legs.length > 0 && (legs.every(l => l.variant)
        ? <p><strong>Course:</strong> Δv {km(totalDv)}{enough(totalDv)} · {Number.isFinite(totalD) ? `${days(totalD)} in transit` : 'time needs a consist'}</p>
        : <p><strong>Course:</strong> <span className="warn">can't be costed until every leg can be flown</span></p>)}
      {fixMsg && <p className="muted small">{fixMsg}</p>}
      {cycle && <p><strong>Full cycle</strong> <span className="muted">({cycle.closed ? 'the loop as drawn' : `then straight back to ${name(course[0])}`})</span>: {Number.isFinite(cycle.periodD)
        ? <>Δv {km(cycle.dvKms)} a loop{enough(cycle.dvKms)} · first loop done {days(cycle.firstRunD)} from now · then <strong className="key-stat">every {days(cycle.periodD)}</strong></>
        : <span className="warn">{legs.every(l => l.variant) ? 'no way back the same way' : 'not until every leg can be flown'}</span>}</p>}
      <p className="muted small">Worked out live from the orbits with patched conics: Lambert transfers on real planetary orbits between planets (level 2), circular-orbit Hohmann, landings and spirals within a system (level 1); the stored edge where a place isn't modelled. Windows inside a planet's system aren't modelled; no refuelling, and stays take no time.{consist ? '' : ' No consist chosen: a high-thrust drive.'}</p>
    </div>;
  }

  /**
   * Dev tool: Simulate run applies this course, best case, to the world (in memory) as if it had flown:
   * a new train each press, parked where it ends. What the world couldn't give or take adds up below.
   */
  function devSimView() {
    if (!dev) return null;
    const st = dev.state, cat = g.catalog;
    const label = (k: Id) => cat.cargo_types.some(c => c.id === k) ? cargoLabel(cat, k) : carTypeOf(cat, k)?.name ?? k;
    const tally = (t: Tally, cars = false) => Object.entries(t).flatMap(([n, r]) => Object.entries(r).map(([k, q]) => `${name(n)}: ${cars ? `${q} × ${label(k)}` : `${Math.round(q * 10) / 10} ${cat.cargo_types.find(c => c.id === k)?.class === 'crew' ? 'people' : 't'} ${label(k)}`}`));
    const debt = st ? [...tally(st.debt.cargo), ...tally(st.debt.cars, true)] : [], excess = st ? [...tally(st.excess.cargo), ...tally(st.excess.cars, true)] : [];
    const ok = course.length >= 2 && !courseProblems.length && !passAt.some(k => !isPass(routes[k - 1]));
    const simulate = () => dev.simulate(courseToVoyage(g.catalog, w, course, plan, now, consist, `sim-${(st?.runs ?? 0) + 1}`, routes, ordersOn, repeatsOn, false, parkingNow()));
    return <div className="lp-devsim">
      <p><strong>Dev: simulate run</strong> <span className="muted small">· as if it flew, best case: the world changes in memory, a new train each press, no time passes</span></p>
      <p><button onClick={simulate} disabled={!ok} title="Apply one run of this course to the world">Simulate run</button>{' '}
        {st && <button onClick={dev.reset} title="Put the world back as it was before the first simulated run">Reset world</button>}{' '}
        {st && <span className="muted small">{st.runs} run{st.runs === 1 ? '' : 's'} applied</span>}</p>
      {st && <div className="small">
        <p><strong>Debt</strong> <span className="muted">(taken but not there, summed over the runs)</span>: {debt.length ? <span className="warn">{debt.join(' · ')}</span> : <span className="muted">none</span>}</p>
        <p><strong>Excess</strong> <span className="muted">(left with no room, or nowhere, summed)</span>: {excess.length ? <span className="warn">{excess.join(' · ')}</span> : <span className="muted">none</span>}</p>
        {st.last && <details><summary>Last run: train {st.last.train.movers.join(', ')} parked at {st.last.train.node ? name(st.last.train.node) : '?'}{st.last.problems.length ? <span className="bad"> · {st.last.problems.length} hardware problem{st.last.problems.length === 1 ? '' : 's'}</span> : null}{st.last.invalid.length ? <span className="bad"> · {st.last.invalid.length} validation error{st.last.invalid.length === 1 ? '' : 's'}</span> : null}</summary>
          <ul>{st.last.log.map((l, i) => <li key={i}>{l}</li>)}</ul>
          {st.last.problems.length > 0 && <ul>{st.last.problems.map((p, i) => <li key={i} className="bad">{p}</li>)}</ul>}
          {st.last.invalid.length > 0 && <ul>{st.last.invalid.map((p, i) => <li key={i} className="bad">{p}</li>)}</ul>}
        </details>}
      </div>}
    </div>;
  }

  function saveVoyage() {
    const taken = new Set(existingIds ?? g.plans.voyages.map(v => v.id));
    if (repeatsOn) {
      let n = 1; while (taken.has(`service-${n}`)) n++;
      const sv = courseToService(g.catalog, w, course, plan, now, consist, `service-${n}`, routes, ordersOn);
      if ('error' in sv) { setFixMsg(`Can't repeat as a service: ${sv.error}.`); return; }
      onSaveService?.(sv);
      return;
    }
    let n = 1; while (taken.has(`course-${n}`)) n++;
    onSaveVoyage?.(courseToVoyage(g.catalog, w, course, plan, now, consist, `course-${n}`, routes, ordersOn, repeatsOn, false, parkingNow()));
  }

  return <section className="leg-planner">
    <div className="lp-head">
      <h2>Planner</h2>
      <span className="lp-consist-sum" title="The train as it leaves the first stop. The consist is chosen, and its cars and fuel deployed, in the phase customizer">{consist && cs.mover ? <>Train: <strong>{cs.mover.name}{cs.count > 1 ? ` × ${cs.count}` : ''}</strong>{consist.cars.length ? ` + ${consist.cars.length} car${consist.cars.length === 1 ? '' : 's'}` : ''} · Δv {cs.dvKms.toFixed(2)} km/s</> : <span className="muted">no consist: chosen in the phase customizer</span>}</span>
      {onSaveVoyage && course.length >= 2 && <button onClick={saveVoyage} disabled={courseProblems.length > 0 || passAt.some(k => !isPass(routes[k - 1]))} title={passAt.some(k => !isPass(routes[k - 1])) ? 'The course has passes: settle them in the leg optimizer first' : consist ? 'Save this course and consist as a draft voyage in Voyages' : 'Save this course as a pseudovoyage in Voyages: a draft with no consist, kept to try consists on'}>
        Send to Voyages{repeatsOn ? ' as a service' : consist ? '' : ' (no consist)'}</button>}
    </div>
    {stage === 'review' ? phaseView() : stage === 'phases' ? customizerView() : stage === 'route' ? routeView() : <>
    <p className="order-title"><strong>Course plotter</strong> <span className="muted">· {title}</span></p>
    {courseStepper()}
    <div className="panes">
      <div className="pane">
        <h3>Previous</h3>
        {last ? <Schematic world={w} view={viewOf(w, last)} here={lastPick} passes={lastIsPass ? n => n === last ? { ok: true, why: '' } : undefined : undefined} />
          : <div className="schematic read-only empty"><p className="muted">The course starts wherever you confirm first.</p></div>}
      </div>
      <div className="pane current">
        <h3>Current {pick && <span className="muted">· {pickName(pick)}</span>}</h3>
        <Schematic world={w} view={view} here={lastPick} selected={pick} onView={setView} onPick={id => setPick(id === pick ? undefined : id)} passes={passOffer} />
        {(() => { const stops = course.filter((_, k) => !passAt.includes(k)).length, start = course[0], ok = stops >= 2 && last !== start;
          return <p className="reach-list"><button className={'chip-btn' + (start && pick === start ? ' sel' : '')} disabled={!ok} onClick={() => { setView(viewOf(w, start)); setPick(start); }}
            title={ok ? `Pick ${name(start)} again, closing the course where it started (for a service, say)` : stops < 2 ? 'Once two stops (not passes) are confirmed, this picks the start again' : 'The course is back at its start'}>↩ Return to start{start ? `: ${name(start)}` : ''}</button></p>; })()}
      </div>
    </div>
    <div className="lp-foot">
      {courseSummary()}
      <div className="lp-controls">
        <span className="muted legend"><span className="key here" /> here <span className="key sel" /> picked</span>
        <span className="buttons">
          <button onClick={reset} disabled={!course.length && !pick && view.level === 'system'}>Reset</button>
          <button onClick={back} disabled={!course.length}>Back</button>
          <button onClick={confirm} disabled={pickBlocked} className="primary" title={afterPass && !afterPass.ok ? `Can't go there after the pass: ${afterPass.text}` : 'Confirm (F)'}>Confirm <kbd>F</kbd></button>
          <button onClick={() => setStage('phases')} disabled={course.length < 2 || courseProblems.length > 0} title={courseProblems.length ? `Course invalid: ${courseProblems.join('; ')}` : 'On to the phase customizer: what happens at each stop and pass'}>Next: phase customizer →</button>
        </span>
      </div>
    </div>
    </>}
  </section>;
}
