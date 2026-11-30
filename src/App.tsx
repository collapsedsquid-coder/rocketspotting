import { useMemo, useState } from 'react';
import type { Game } from './data/schema';
import { applyFiles, isComplete, parseFile, toBundle, LoadError } from './data/load';
import { validate } from './data/validate';
import { L0Model } from './model/l0';
import { walk } from './planner/walk';
import { demoVoyages, withHypotheticalDumps } from './demo';
import catalog from '../scenarios/starter/catalog.json';
import world from '../scenarios/starter/world.json';
import plans from '../scenarios/starter/plans.json';
import snapshot from '../scenarios/starter/snapshot.json';

const STARTER = { catalog, world, plans, snapshot } as unknown as Game;
type DateMode = 'days' | 'dates' | 'both';

function fmtDay(d: number, epoch: string | undefined, mode: DateMode) {
  if (!epoch || mode === 'days') return `d${d}`;
  const date = new Date(Date.parse(epoch + 'T00:00:00Z') + d * 86400000).toISOString().slice(0, 10);
  return mode === 'dates' ? date : `d${d} · ${date}`;
}

export default function App() {
  const [game, setGame] = useState<Game>(STARTER);
  const [loadMsg, setLoadMsg] = useState<string>('Starter scenario loaded.');
  const [dumps, setDumps] = useState(true);
  const [dateMode, setDateMode] = useState<DateMode>('both');
  const [selected, setSelected] = useState(0);

  const effective = useMemo(() => (dumps ? withHypotheticalDumps(game) : game), [game, dumps]);
  const issues = useMemo(() => validate(effective), [effective]);
  const voyages = useMemo(() => [...effective.plans.voyages, ...demoVoyages()], [effective]);
  const result = useMemo(() => {
    const v = voyages[selected];
    if (!v) return null;
    try { return walk(effective, new L0Model(effective.world), v); }
    catch (e) { return { error: (e as Error).message }; }
  }, [effective, voyages, selected]);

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
          <option value="days">day numbers</option><option value="dates">dates</option><option value="both">both</option>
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
          {voyages.map((v, i) => <button key={v.id + i} className={i === selected ? 'sel' : ''} onClick={() => setSelected(i)}>{v.id}</button>)}
        </nav>
        <div className="walk">
          {result && 'error' in result && <p className="bad">{result.error}</p>}
          {result && !('error' in result) && <>
            <h2>{result.voyage} <span className={result.viable ? 'good' : 'bad'}>{result.viable ? 'viable' : 'not viable'}</span>
              {result.viable && !result.activatable && <span className="warn"> draft only: uses hypotheticals</span>}</h2>
            <p className="muted">Δv own {result.totals.dvOwn} km/s · external {result.totals.dvExt} km/s · propellant {result.totals.propUsed} t · {result.totals.days} days</p>
            {result.problems.length > 0 && <ul className="issues">{result.problems.map((p, k) => <li key={k} className="error">{p}</li>)}</ul>}
            {result.hypotheticals.length > 0 && <p className="warn">Hypothetical: {result.hypotheticals.join('; ')}</p>}
            <table>
              <thead><tr><th>Day</th><th>Phase</th><th>Days</th><th>Δv own</th><th>Δv ext</th><th>Prop used t</th><th>Mass after t</th><th>Prop left t</th><th>Notes</th></tr></thead>
              <tbody>{result.rows.map((r, k) => <tr key={k} className={r.kind}>
                <td>{fmtDay(r.day, epoch, dateMode)}{r.waitD ? <span className="muted"> (waited {r.waitD})</span> : null}</td>
                <td>{r.label}</td><td>{r.durationD || ''}</td>
                <td>{r.dvOwn || ''}</td><td>{r.dvExt || ''}</td><td>{r.propUsed || ''}</td>
                <td>{r.massAfter}</td>
                <td>{Object.entries(r.propLeft).map(([p, q]) => `${p} ${q}`).join(', ')}</td>
                <td>{r.notes.join('; ')}</td>
              </tr>)}</tbody>
            </table>
          </>}
        </div>
      </section>
    </main>
  );
}
