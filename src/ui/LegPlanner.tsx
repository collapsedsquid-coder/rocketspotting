import { useEffect, useState } from 'react';
import type { Id } from '../data/schema';
import { nodeName } from '../atlas';
import { nextStops, SYSTEM, viewOf, type SchematicView } from '../schematic';
import { useGame } from './game';
import { Schematic } from './Schematic';

// The leg planner: lay a course stop by stop on the schematic map. Two panes side by side: on the
// left, where the course is now (read-only); on the right, where you click through to the next stop
// and confirm it. Not hooked up to voyages yet.

export function LegPlanner() {
  const g = useGame();
  const w = g.world;
  const [course, setCourse] = useState<Id[]>([]);
  const [view, setView] = useState<SchematicView>(SYSTEM);
  const [pick, setPick] = useState<Id | undefined>();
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
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return;
      e.preventDefault();
      confirm();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  return <section className="leg-planner">
    <h2>Leg planner</h2>
    <p className="order-title"><strong>{title}</strong></p>
    <div className="panes">
      <div className="pane">
        <h3>Previous {last ? <span className="muted">· {name(last)}</span> : <span className="muted">· none yet</span>}</h3>
        {last ? <Schematic world={w} view={viewOf(w, last)} here={last} />
          : <div className="schematic read-only empty"><p className="muted">The course starts wherever you confirm first.</p></div>}
      </div>
      <div className="pane current">
        <h3>Current {pick && <span className="muted">· {name(pick)}{last && pick !== last && !direct(last, pick) ? <span className="warn"> · no direct leg from {name(last)}</span> : null}</span>}</h3>
        <Schematic world={w} view={view} here={last} selected={pick} reachable={reach} onView={setView} onPick={id => setPick(id === pick ? undefined : id)} />
        {last && <p className="reach-list"><span className="muted">One leg from {name(last)}: </span>{reach.size === 0 ? <span className="muted">nowhere</span>
          : [...reach].map(id => <button key={id} className={'chip-btn' + (id === pick ? ' sel' : '')} onClick={() => { setView(viewOf(w, id)); setPick(id); }}>{name(id)}</button>)}</p>}
      </div>
    </div>
    <div className="bar actions">
      <span className="muted legend"><span className="key here" /> here <span className="key reach" /> one leg away <span className="key sel" /> picked</span>
      <span className="buttons">
        <button onClick={reset} disabled={!course.length && !pick && view.level === 'system'}>Reset</button>
        <button onClick={back} disabled={!course.length}>Back</button>
        <button onClick={confirm} disabled={!pick || pick === last} className="primary" title="Confirm (F)">Confirm <kbd>F</kbd></button>
      </span>
    </div>
    <p className="course">{course.length === 0 ? <span className="muted">No stops yet.</span> : course.map((id, i) => <span key={i}>
      {i > 0 && <span className={direct(course[i - 1], id) ? 'muted' : 'warn'} title={direct(course[i - 1], id) ? '' : 'no direct leg'}>{direct(course[i - 1], id) ? ' → ' : ' ⇢ '}</span>}
      <span className="chip">{name(id)}</span></span>)}</p>
  </section>;
}
