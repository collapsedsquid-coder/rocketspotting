import { useEffect, useMemo, useState } from 'react';
import type { Id } from '../data/schema';
import { nodeName } from '../atlas';
import { nextStops, SYSTEM, viewOf, type SchematicView } from '../schematic';
import { useGame } from './game';
import { Schematic } from './Schematic';
import { ConsistPicker } from './ConsistPicker';
import { consistStats, cycleEstimate, fixFuel, legCosts, livePlanner, storedPlanner, tripPhases, type Consist } from '../planner/course';
import { Consist as ConsistCell } from './cells';
import { CourseMap } from './CourseMap';
import { L0Model } from '../model/l0';
import { calendarDate, days, fromToday } from './time';
import { fmtMass } from '../format';

// The leg planner: lay a course stop by stop on the schematic map. Two panes side by side: on the
// left, where the course is now (read-only); on the right, where you click through to the next stop
// and confirm it. Not hooked up to voyages yet.

/** Places the live mode offers as quick picks: anywhere goes there, so these are just the usual stops. */
const COMMON = ['leo', 'llo', 'psyche_orbit', 'callisto_orbit'];

export function LegPlanner({ live = false }: { live?: boolean }) {
  const g = useGame();
  const w = g.world;
  const [course, setCourse] = useState<Id[]>([]);
  const [view, setView] = useState<SchematicView>(SYSTEM);
  const [pick, setPick] = useState<Id | undefined>();
  const [consist, setConsist] = useState<Consist | undefined>();
  const [picking, setPicking] = useState(false);
  const [fixMsg, setFixMsg] = useState('');
  // The second step: the course broken into phases.
  const [stage, setStage] = useState<'course' | 'phases'>('course');
  const model = useMemo(() => new L0Model(w), [w]);
  const now = g.snapshot.now_d;
  const cs = consistStats(g.catalog, consist);
  const plan = useMemo(() => (live ? livePlanner(w, model, g.catalog, consist) : storedPlanner(w, model, cs.mover)), [live, w, model, g.catalog, consist, cs.mover]);
  const legs = useMemo(() => course.slice(1).map((to, i) => plan(course[i], to, now)), [course, plan, now]);
  const cycle = useMemo(() => cycleEstimate(course, now, plan, live ? 'direct' : 'retrace'), [course, now, plan, live]);
  const phases = useMemo(() => (stage === 'phases' ? tripPhases(g.catalog, w, course, now, plan, consist) : []), [stage, g.catalog, w, course, now, plan, consist]);
  const last = course[course.length - 1];
  const reach = nextStops(w, last);
  const name = (id: Id) => nodeName(w, id);
  const order = course.length + 1;
  const title = !last ? `Order ${order}: pick where the course starts`
    : pick ? `Order ${order}: from ${name(last)} to ${name(pick)}` : `Order ${order}: from ${name(last)}, pick the next stop`;
  const direct = (a: Id, b: Id) => w.edges.some(e => e.from === a && e.to === b);

  const confirm = () => { if (!pick || pick === last) return; setCourse([...course, pick]); setPick(undefined); };
  const back = () => {
    if (!course.length) return;
    const undone = course[course.length - 1];
    setCourse(course.slice(0, -1));
    setPick(undone);
    setView(viewOf(w, undone));
  };
  const reset = () => { setCourse([]); setPick(undefined); setView(SYSTEM); };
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
  const when = (d: number) => `${fromToday(d, now)} (${calendarDate(d, epoch)})`;
  const km = (x: number) => Number.isFinite(x) ? `${x.toFixed(2)} km/s` : '—';
  const totalDv = legs.reduce((a, l) => a + l.dvKms, 0);
  const totalD = legs.reduce((a, l) => a + l.tripDays, 0);
  // The fix: fuel up (or trim the fuel) to just this Δv. See fixFuel for the order it goes in.
  const fix = (need: number) => {
    if (!consist) return;
    const next = fixFuel(g.catalog, consist, need);
    setConsist(next);
    const after = consistStats(g.catalog, next).dvKms;
    setFixMsg(after + 1e-6 >= need ? `Fuelled to ${km(after)}.` : `Still short by ${km(need - after)}: no free coupler left for another tender.`);
  };
  const enough = (need: number) => !consist || !Number.isFinite(need) ? null : <>
    {cs.dvKms >= need ? <span className="good"> · enough ({km(cs.dvKms - need)} spare)</span> : <span className="bad"> · short by {km(need - cs.dvKms)}</span>}
    {' '}<button className="fix-btn" onClick={() => fix(need)} title={cs.dvKms >= need ? 'Empty fuel down to just enough: tenders first, last one first, then the mover' : 'Fill the mover, then its tenders, then add tenders on free couplers'}>{cs.dvKms >= need ? 'trim fuel' : 'fuel up'}</button>
  </>;
  function phaseView() {
    const fuel = phases.some(p => p.propT !== undefined);
    const t0 = phases[0]?.startDay ?? now;
    const end = phases.length ? phases[phases.length - 1].startDay + phases[phases.length - 1].durationD : t0;
    const short = phases.find(p => p.short);
    const mt = (d: number) => `T+${days(d - t0)}`;
    const t = (x: number | undefined) => x === undefined ? '' : fmtMass(Math.max(0, x));
    const carTypes = (consist?.cars ?? []).map(x => x.type);
    return <>
      <div className="lp-phase-head">
        <button onClick={() => setStage('course')}>← Back to the course</button>
        <p className="order-title"><strong>{course.map(name).join(' → ')}</strong> <span className="muted">· the simplest course on the main drive{consist && cs.mover ? ` · ${cs.mover.name}` : ' · no consist chosen'}</span></p>
      </div>
      <table className="lp-phases">
        <thead><tr>
          <th>Mission time</th><th>Phase</th><th>Ends</th><th>Δv</th>
          {fuel ? <><th>Prop used</th><th>Mass after</th><th>Consist</th><th>Prop left</th></> : <><th>Total Δv</th><th /><th /><th /></>}
          <th>Notes</th>
        </tr></thead>
        <tbody>{phases.map((p, i) => <tr key={i} className={[p.kind === 'stay' ? 'stay' : '', p.short ? 'short' : ''].join(' ')}>
          <td>{mt(p.startDay)}</td>
          <td>{p.label}{p.durationD > 0 ? <span className="muted"> ({days(p.durationD)})</span> : null}</td>
          <td>{when(p.startDay + p.durationD)}</td>
          <td>{p.dvKms > 0 ? p.dvKms.toFixed(2) : Number.isNaN(p.dvKms) ? '—' : ''}</td>
          {fuel ? <>
            <td>{p.propT ? t(p.propT) : ''}</td>
            <td>{t(p.massT)}</td>
            <td><ConsistCell cars={carTypes} catalog={g.catalog} /></td>
            <td>{p.propLeftT !== undefined ? (p.propLeftT < -1e-6 ? `short ${fmtMass(-p.propLeftT)}` : `${fmtMass(p.propLeftT)} ${cs.mode?.propellant ? g.catalog.cargo_types.find(k => k.id === cs.mode!.propellant)?.abbr ?? '' : ''}`) : ''}</td>
          </> : <><td>{Number.isFinite(p.totalDvKms) ? p.totalDvKms.toFixed(2) : '—'}</td><td /><td /><td /></>}
          <td className="muted">{p.note ?? ''}</td>
        </tr>)}</tbody>
      </table>
      <p><strong>Total:</strong> Δv {km(phases.reduce((a, p) => a + (Number.isFinite(p.dvKms) ? p.dvKms : 0), 0))} · arrives {when(end)}, <strong className="key-stat">{days(end - t0)}</strong> after setting out{short ? <span className="bad"> · runs out of propellant at "{short.label}"</span> : null}</p>
      <CourseMap world={w} course={course} costs={legCosts(phases, course.length - 1)} fuel={fuel} />
      <p className="muted small">Assumptions, for now: the consist as chosen and nothing loaded or unloaded, only propellant burned (tenders and tanks pooled, no refuelling); each leg the simplest course on the main drive, leaving at its next window; burns take no time, and a low-thrust leg is one long transit.</p>
    </>;
  }

  function courseSummary() {
    if (course.length === 0) return <div className="lp-summary muted">Confirm a first stop, then the next: each leg's cost appears here.</div>;
    return <div className="lp-summary">
      <p className="course">{course.map((id, i) => <span key={i}>
        {i > 0 && <span className={legs[i - 1].variant ? 'muted' : 'warn'}>{legs[i - 1].variant ? ' → ' : ' ⇢ '}</span>}
        <span className="chip">{name(id)}</span></span>)}</p>
      {legs.length > 0 && <table className="lp-legs">
        <thead><tr><th>Leg</th><th>Way</th><th>Δv</th><th>Trip</th><th>Window</th></tr></thead>
        <tbody>{legs.map((l, i) => <tr key={i}>
          <td>{name(l.from)} → {name(l.to)}</td>
          {l.variant ? <>
            {l.source === 'live'
              ? <td title={[l.method, ...(l.notes ?? [])].filter(Boolean).join('\n')}><span className="live-tag">live</span> <span className="muted">{l.method}</span>{l.notes?.length ? <div className="muted small">{l.notes.join('; ')}</div> : null}</td>
              : <td>{l.variant}{l.thrust === 'low' ? <span className="muted"> · low thrust</span> : null}{l.options > 1 ? <span className="muted"> · {l.options - 1} other way{l.options > 2 ? 's' : ''}</span> : null}
                {live && <div className="muted small">stored edge{l.notes?.length ? ` (${l.notes[0].replace(/^stored: /, '')})` : ''}</div>}</td>}
            <td>{km(l.dvKms)}{l.aerocaptureKms > 0 ? <span className="muted"> ({km(l.aerocaptureKms)} by aerocapture)</span> : null}</td>
            <td>{Number.isFinite(l.tripDays) ? days(l.tripDays) : '—'}</td>
            <td>{l.windowPeriodD ? <>every {days(l.windowPeriodD)} · next best {when(l.nextOptimum!)}</> : <span className="muted">always open</span>}</td>
          </> : <td colSpan={4} className="warn">{l.edge ? 'no way to fly it under power' : live ? `not modelled${l.notes?.length ? `: ${l.notes[0].replace(/^stored: /, '')}` : ''}, and no stored leg` : 'no direct leg'}</td>}
        </tr>)}</tbody>
      </table>}
      {legs.length > 0 && (legs.every(l => l.variant)
        ? <p><strong>Course:</strong> Δv {km(totalDv)}{enough(totalDv)} · {Number.isFinite(totalD) ? `${days(totalD)} in transit` : 'time needs a consist'}</p>
        : <p><strong>Course:</strong> <span className="warn">can't be costed until every leg can be flown</span></p>)}
      {fixMsg && <p className="muted small">{fixMsg}</p>}
      {cycle && <p><strong>Full cycle</strong> <span className="muted">({cycle.closed ? 'the loop as drawn' : live ? `then straight back to ${name(course[0])}` : 'out and back the same way'})</span>: {Number.isFinite(cycle.periodD)
        ? <>Δv {km(cycle.dvKms)} a loop{enough(cycle.dvKms)} · first loop done {days(cycle.firstRunD)} from now · then <strong className="key-stat">every {days(cycle.periodD)}</strong></>
        : <span className="warn">{legs.every(l => l.variant) ? 'no way back the same way' : 'not until every leg can be flown'}</span>}</p>}
      {live ? <p className="muted small">Worked out live from the orbits with patched conics: Lambert transfers on real planetary orbits between planets (level 2), circular-orbit Hohmann, landings and spirals within a system (level 1); the stored edge where a place isn't modelled. Windows inside a planet's system aren't modelled; no refuelling, and stays take no time.{consist ? '' : ' No consist chosen: a high-thrust drive.'}</p>
      : <p className="muted small">Each leg the plain way on the main drive (Hohmann at its best window; low-thrust drives spiral), full Δv with no aerocapture or assists taken off; no refuelling, and stays take no time.{consist ? '' : ' No consist chosen: any drive.'}{cs.cargoT > 0 ? ` Carrying ${fmtMass(cs.cargoT)}.` : ''}</p>}
    </div>;
  }

  return <section className="leg-planner">
    <div className="lp-head">
      <h2>Leg planner</h2>
      <button onClick={() => setPicking(!picking)} aria-expanded={picking}>{consist && cs.mover ? <>Consist: <strong>{cs.mover.name}</strong>{consist.cars.length ? ` + ${consist.cars.length} car${consist.cars.length === 1 ? '' : 's'}` : ''} · Δv {cs.dvKms.toFixed(2)} km/s</> : 'Select consist'}</button>
    </div>
    {picking && <ConsistPicker catalog={g.catalog} value={consist} onChange={setConsist} onClose={() => setPicking(false)} />}
    {stage === 'phases' ? phaseView() : <>
    <p className="order-title"><strong>{title}</strong></p>
    <div className="panes">
      <div className="pane">
        <h3>Previous {last ? <span className="muted">· {name(last)}</span> : <span className="muted">· none yet</span>}</h3>
        {last ? <Schematic world={w} view={viewOf(w, last)} here={last} />
          : <div className="schematic read-only empty"><p className="muted">The course starts wherever you confirm first.</p></div>}
      </div>
      <div className="pane current">
        <h3>Current {pick && <span className="muted">· {name(pick)}{last && pick !== last && !direct(last, pick) ? <span className={live ? 'muted' : 'warn'}> · {live ? 'no stored leg: worked out live' : `no direct leg from ${name(last)}`}</span> : null}</span>}</h3>
        <Schematic world={w} view={view} here={last} selected={pick} reachable={reach} onView={setView} onPick={id => setPick(id === pick ? undefined : id)} />
        {live ? <p className="reach-list"><span className="muted">Common destinations: </span>{COMMON.filter(id => w.nodes.some(n => n.id === id)).map(id => <button key={id} className={'chip-btn' + (id === pick ? ' sel' : '')} onClick={() => { setView(viewOf(w, id)); setPick(id); }}>{name(id)}</button>)}</p>
        : last && <p className="reach-list"><span className="muted">One leg from {name(last)}: </span>{reach.size === 0 ? <span className="muted">nowhere</span>
          : [...reach].map(id => <button key={id} className={'chip-btn' + (id === pick ? ' sel' : '')} onClick={() => { setView(viewOf(w, id)); setPick(id); }}>{name(id)}</button>)}</p>}
      </div>
    </div>
    <div className="lp-foot">
      {courseSummary()}
      <div className="lp-controls">
        <span className="muted legend"><span className="key here" /> here <span className="key reach" /> one leg away <span className="key sel" /> picked</span>
        <span className="buttons">
          <button onClick={reset} disabled={!course.length && !pick && view.level === 'system'}>Reset</button>
          <button onClick={back} disabled={!course.length}>Back</button>
          <button onClick={confirm} disabled={!pick || pick === last} className="primary" title="Confirm (F)">Confirm <kbd>F</kbd></button>
          <button onClick={() => setStage('phases')} disabled={course.length < 2} title="Break the course into phases">Next →</button>
        </span>
      </div>
    </div>
    </>}
  </section>;
}
