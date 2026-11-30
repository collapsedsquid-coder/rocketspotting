import { useMemo, useState } from 'react';
import type { Game, Voyage } from './data/schema';
import { applyFiles, isComplete, parseFile, toBundle, LoadError } from './data/load';
import { validate } from './data/validate';
import { L0Model } from './model/l0';
import { checkPlan } from './planner/walk';
import { demoVoyages, withHypotheticalDumps } from './demo';
import catalog from '../scenarios/starter/catalog.json';
import world from '../scenarios/starter/world.json';
import plans from '../scenarios/starter/plans.json';
import snapshot from '../scenarios/starter/snapshot.json';

const STARTER = { catalog, world, plans, snapshot } as unknown as Game;
type DateMode = 'days' | 'dates' | 'both';

// Files store absolute day numbers; the UI shows time relative to now (T+12d) and/or the calendar date.
function fmtDay(d: number, now: number, epoch: string | undefined, mode: DateMode) {
  const rel = d - now;
  const t = `T${rel < 0 ? '−' : '+'}${Math.abs(rel).toLocaleString('en-US')}d`;
  if (!epoch || mode === 'days') return t;
  const date = new Date(Date.parse(epoch + 'T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
  return mode === 'dates' ? date : `${t} · ${date}`;
}

export default function App() {
  const [game, setGame] = useState<Game>(STARTER);
  const [loadMsg, setLoadMsg] = useState<string>('Starter scenario loaded.');
  const [dumps, setDumps] = useState(true);
  const [dateMode, setDateMode] = useState<DateMode>('both');
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<'stock' | 'hardware'>('stock');

  const effective = useMemo(() => (dumps ? withHypotheticalDumps(game) : game), [game, dumps]);
  const issues = useMemo(() => validate(effective), [effective]);
  const voyages = useMemo(() => {
    const saved = effective.plans.voyages;
    return [...saved, ...demoVoyages().filter(d => !saved.some(v => v.id === d.id))];
  }, [effective]);
  const check = useMemo(() => {
    const v = voyages[selected];
    if (!v) return null;
    try { return checkPlan(effective, new L0Model(effective.world), v); }
    catch (e) { return { error: (e as Error).message }; }
  }, [effective, voyages, selected]);

  function store(v: Voyage, status: Voyage['status']) {
    const saved = { ...structuredClone(v), status };
    const list = game.plans.voyages.filter(x => x.id !== v.id);
    setGame({ ...game, plans: { ...game.plans, voyages: [...list, saved] } });
    setSelected(list.length);
    setLoadMsg(status === 'active' ? `Activated ${v.id}.` : `Saved ${v.id} as a draft.`);
  }

  function activate(v: Voyage) {
    if (!check || 'error' in check || !check.activatable) return;
    if (check.status === 'confirm' && !window.confirm(`Not enough fuel at a stop with today's stock:\n\n${check.fuelWarnings.join('\n')}\n\nThose legs will scrub and wait for fuel. Activate anyway?`)) return;
    store(v, 'active');
  }

  async function onFiles(list: FileList | null) {
    if (!list?.length) return;
    try {
      const files = await Promise.all([...list].map(async f => parseFile(await f.text(), f.name)));
      const g = applyFiles(files, game);
      if (!isComplete(g)) throw new LoadError('incomplete game');
      setGame(g);
      setSelected(0);
      setLoadMsg(`Loaded ${[...list].map(f => f.name).join(', ')}.`);
    } catch (e) {
      setLoadMsg(`Not loaded: ${(e as Error).message}`);
    }
  }

  function save() {
    const blob = new Blob([JSON.stringify(toBundle(game), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rocketspotting-save.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const errors = issues.filter(i => i.level === 'error');
  const warnings = issues.filter(i => i.level === 'warning');
  const epoch = effective.world.epoch;

  return (
    <main>
      <header>
        <h1>Rocketspotting</h1>
        <p className="sub">Milestones 1–2: data layer and level-0 voyage walk</p>
      </header>

      <section className="bar">
        <label className="btn">Load save or mod… <input type="file" accept=".json" multiple hidden onChange={e => onFiles(e.target.files)} /></label>
        <button onClick={save}>Download save</button>
        <button onClick={() => { setGame(STARTER); setLoadMsg('Starter scenario loaded.'); }}>Reset to starter</button>
        <label><input type="checkbox" checked={dumps} onChange={e => setDumps(e.target.checked)} /> Include hypothetical fuel dumps</label>
        <label>Show <select value={dateMode} onChange={e => setDateMode(e.target.value as DateMode)}>
          <option value="days">days from now (T+)</option><option value="dates">dates</option><option value="both">both</option>
        </select></label>
      </section>
      <p className="msg">{loadMsg}</p>

      <section>
        <h2>Validation <span className={errors.length ? 'bad' : 'good'}>{errors.length} errors</span> <span className="muted">{warnings.length} warnings</span></h2>
        {issues.length > 0 && <ul className="issues">{issues.map((i, k) => <li key={k} className={i.level}><code>{i.where}</code> {i.message}</li>)}</ul>}
      </section>

      <section className="split">
        <nav>
          <h2>Voyages</h2>
          {voyages.map((v, i) => <button key={v.id + i} className={i === selected ? 'sel' : ''} onClick={() => setSelected(i)}>{v.id}{game.plans.voyages.some(x => x.id === v.id) ? <span className="muted"> · {v.status}</span> : <span className="muted"> · example</span>}</button>)}
        </nav>
        <div className="walk">
          {check && 'error' in check && <p className="bad">{check.error}</p>}
          {check && !('error' in check) && (() => {
            const v = voyages[selected];
            const w = view === 'stock' ? check.stock : check.hardware;
            const badge = check.status === 'blocked' ? <span className="bad">blocked</span>
              : check.status === 'confirm' ? <span className="warn">will scrub: needs confirmation</span>
              : <span className="good">ready</span>;
            return <>
              <h2>{v.id} {badge} {check.hypotheticals.length > 0 && <span className="warn">· draft only (hypotheticals)</span>} <span className="muted">· {v.status}</span></h2>
              {check.hardwareProblems.length > 0 && <><h3>Can't fly (blocks activation)</h3><ul className="issues">{check.hardwareProblems.map((p, k) => <li key={k} className="error">{p}</li>)}</ul></>}
              {check.fuelWarnings.length > 0 && <><h3>Will scrub with today's stock</h3><ul className="issues">{check.fuelWarnings.map((p, k) => <li key={k} className="warning">{p}</li>)}</ul></>}
              {check.cargoNotes.length > 0 && <><h3>Less cargo than asked</h3><ul className="issues">{check.cargoNotes.map((p, k) => <li key={k} className="note">{p}</li>)}</ul></>}
              {check.hypotheticals.length > 0 && <p className="warn">Hypothetical: {check.hypotheticals.join('; ')}</p>}
              <div className="bar">
                <button onClick={() => store(v, 'draft')}>Save as draft</button>
                <button disabled={!check.activatable} onClick={() => activate(v)} title={check.activatable ? '' : check.status === 'blocked' ? 'Fix the problems first' : 'Uses hypothetical entities'}>Activate</button>
                <label>Walk with <select value={view} onChange={e => setView(e.target.value as 'stock' | 'hardware')}>
                  <option value="stock">today's stock</option><option value="hardware">full stock (hardware check)</option>
                </select></label>
              </div>
              <p className="muted">Δv own {w.totals.dvOwn} km/s · external {w.totals.dvExt} km/s · propellant {w.totals.propUsed} t · {w.totals.days} days</p>
              <table>
                <thead><tr><th>Day</th><th>Phase</th><th>Days</th><th>Δv own</th><th>Δv ext</th><th>Prop used t</th><th>Mass after t</th><th>Prop left t</th><th>Notes</th></tr></thead>
                <tbody>{w.rows.map((r, k) => <tr key={k} className={r.kind + (r.scrub ? ' scrub' : '')}>
                  <td>{fmtDay(r.day, effective.snapshot.now_d, epoch, dateMode)}{r.waitD ? <span className="muted"> (waited {r.waitD})</span> : null}</td>
                  <td>{r.label}</td><td>{r.durationD || ''}</td>
                  <td>{r.dvOwn || ''}</td><td>{r.dvExt || ''}</td><td>{r.propUsed || ''}</td>
                  <td>{r.massAfter}</td>
                  <td>{Object.entries(r.propLeft).map(([p, q]) => `${p} ${q}`).join(', ')}</td>
                  <td>{r.notes.join('; ')}</td>
                </tr>)}</tbody>
              </table>
            </>;
          })()}
        </div>
      </section>
    </main>
  );
}
