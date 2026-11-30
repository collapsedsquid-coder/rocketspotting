import { useEffect, useMemo, useState } from 'react';
import type { Game, Voyage } from './data/schema';
import { applyFiles, isComplete, parseFile, toBundle, LoadError } from './data/load';
import { validate } from './data/validate';
import { L0Model } from './model/l0';
import { checkPlan, type MassPart } from './planner/walk';
import { demoVoyages, withHypotheticalDumps } from './demo';
import { fmtMass } from './format';
import { ClickTip, Hint, Th } from './ui/Th';
import { OptionsMenu } from './ui/OptionsMenu';
import { HelpMenu } from './ui/HelpMenu';
import { VoyageNotes } from './ui/VoyageNotes';
import { applyTheme, loadOptions, saveOptions, type Options } from './ui/options';
import { calendarDate, days, fromToday, missionTime, realTime, type RealMode } from './ui/time';
import catalog from '../scenarios/starter/catalog.json';
import world from '../scenarios/starter/world.json';
import plans from '../scenarios/starter/plans.json';
import snapshot from '../scenarios/starter/snapshot.json';

const STARTER = { catalog, world, plans, snapshot } as unknown as Game;

/** "250 kN", or newtons below 1 kN. */
const fmtThrust = (kn: number) => (kn >= 1 ? `${kn.toLocaleString('en-US')} kN` : `${+(kn * 1000).toPrecision(3)} N`);

/** "1 × Liburna NTER · nuclear thermal, Isp 900 s, 250 kN" per mover class. Names will open an encyclopedia entry later. */
function MoverLine({ voyage, catalog }: { voyage: Voyage; catalog: Game['catalog'] }) {
  const counts = new Map<string, number>();
  for (const id of voyage.movers) counts.set(id, (counts.get(id) ?? 0) + 1);
  return <p className="movers">{[...counts].map(([id, n], i) => {
    const mc = catalog.mover_classes.find(m => m.id === id);
    const p = mc?.modes.find(m => m.primary) ?? mc?.modes[0];
    const kind = p?.kind.replace(/_/g, ' ');
    const specs = [kind, p?.isp_s ? `Isp ${p.isp_s.toLocaleString('en-US')} s` : null, p?.thrust_kn ? fmtThrust(p.thrust_kn * n) + (n > 1 ? ' total' : '') : null].filter(Boolean).join(', ');
    return <span key={id}>{i > 0 ? ' + ' : ''}{n} × <strong className="mover-name">{mc?.name ?? id}</strong> {n === 1 ? 'mover' : 'movers'}{specs ? <span className="muted"> · {specs}</span> : null}</span>;
  })}</p>;
}

/** Tip for the opening stay: how long it lasts before departure, and how much of that is waiting. */
function prepTip(r: { day: number; waitD?: number }, t0: number, v: Voyage): string {
  const total = t0 - r.day;
  const wait = r.waitD ?? 0;
  const work = total - wait;
  let tip = `Opening stay: ${days(total)} before departure. `;
  tip += wait > 0
    ? `${days(work)} of loading and preparation, then ${days(wait)} of cycle wait for the next launch window.`
    : 'All of it is loading and preparation, with no wait for a launch window.';
  if (v.closing === 'opening') tip += ' This stay is also where the voyage ends and the next run begins, so on later runs the cycle wait depends on when the train gets back.';
  return tip;
}

/** The "Mass after" breakdown: what it takes to carry each thing, with the payload itself in brackets. */
function MassBreakdown({ parts }: { parts: MassPart[] }) {
  return <table className="breakdown"><tbody>
    {parts.map((p, i) => {
      const payload = p.contents ? Object.values(p.contents).reduce((a, b) => a + b, 0) : undefined;
      return <tr key={i}>
        <td>{p.label}</td>
        <td>{fmtMass(p.t)}{payload !== undefined && Math.abs(payload - p.t) > 0.0005 ? <span className="muted"> ({fmtMass(payload)})</span> : null}</td>
      </tr>;
    })}
  </tbody></table>;
}

/** Car groups for the Consist column. Crew cars are their own group; aeroshells, instrument pods
 *  and other cars that carry nothing are "modules", after the design doc's mission modules. */
function carGroup(kind: string): 'tender' | 'cargo' | 'crew' | 'mover' | 'cradle' | 'enabler' | 'module' {
  if (kind === 'tender') return 'tender';
  if (kind === 'aeroshell' || kind === 'enabler') return 'enabler'; // helps the voyage itself
  if (kind === 'mover') return 'mover';
  if (kind === 'cradle') return 'cradle';
  if (kind === 'crew') return 'crew';
  if (kind === 'cargo' || kind === 'tank' || kind === 'parcel') return 'cargo';
  return 'module';
}
const GROUP_WORDS: Record<string, [string, string]> = { tender: ['tender', 'tenders'], cargo: ['freight', 'freight'], crew: ['sleeper', 'sleepers'], mover: ['mover', 'movers'], cradle: ['cradle', 'cradles'], enabler: ['enabler', 'enablers'], module: ['module', 'modules'] };

/** "1 tender · 1 cargo · 2 modules"; groups with no cars are left out. Click for the cars themselves. */
function Consist({ cars, catalog }: { cars: string[]; catalog: Game['catalog'] }) {
  if (cars.length === 0) return <span className="muted">no cars</span>;
  const mover = (id: string) => catalog.mover_classes.find(m => m.id === id);
  const kind = (id: string) => catalog.car_types.find(c => c.id === id)?.kind ?? (mover(id) ? 'mover' : 'module');
  const label = (id: string) => catalog.car_types.find(c => c.id === id)?.name ?? (mover(id) ? `${mover(id)!.name} (carried)` : id);
  const groups = new Map<string, number>();
  for (const id of cars) { const g = carGroup(kind(id)); groups.set(g, (groups.get(g) ?? 0) + 1); }
  const order = ['tender', 'cargo', 'crew', 'cradle', 'mover', 'enabler', 'module'].filter(g => groups.has(g));
  const summary = order.map(g => { const n = groups.get(g)!; return `${n}\u00a0${GROUP_WORDS[g][n === 1 ? 0 : 1]}`; }).join(' · '); // non-breaking space: "1 module" never splits
  const types = new Map<string, number>();
  for (const id of cars) types.set(id, (types.get(id) ?? 0) + 1);
  return <ClickTip label={summary}>
    <table className="breakdown"><tbody>
      {[...types].map(([id, n]) => <tr key={id}><td>{n} ×</td><td>{label(id)}</td></tr>)}
    </tbody></table>
  </ClickTip>;
}

/** Δv as "own + external", the external part in green; blank when both are zero. */
function Dv({ own, ext }: { own: number; ext: number }) {
  if (!own && !ext) return null;
  return <span className="dv">{own || 0}{ext ? <> + <span className="ext">{ext}</span></> : null}</span>;
}

/** Mass by propellant, one line each: "64.9 t LH2", "12 kg H2/O2". */
function Tonnes({ by, abbr }: { by: Record<string, number>; abbr: (id: string) => string }) {
  const entries = Object.entries(by);
  if (entries.length === 0) return null;
  return <>{entries.map(([k, q]) => <div key={k}>{fmtMass(q)}{'\u00a0'}{abbr(k)}</div>)}</>;
}

// Column tips, kept together so they're easy to improve.
const TIPS = {
  mission: 'Mission time: days after departure (T+), which is the end of the opening stay. Each row shows when its phase starts. The opening stay shows "prep"; hover it for how long it lasts and why.',
  phase: 'What happens: a stay at a node, a departure or arrival burn, a transit between bodies, or a local hop. The number in brackets is how long it lasts.',
  ends: 'When this phase ends on the first run: time from today (in years beyond two years), or the calendar date. Click the header to switch. A ≥ means a scrub before it will delay it by an unknown amount.',
  dv: 'Change in velocity, in km/s: what the movers burn with their own drives, plus (in green) any provided externally, by something outside the train: aerocapture now, assists later.',
  prop: 'Propellant burned in this phase, in tonnes. It comes from tenders first, in consist order, then from the movers\' tanks.',
  mass: 'Everything moving together after this phase. Click a value for the breakdown: the movers dry, then what it takes to carry each propellant and cargo (cars included), with the payload itself in brackets.',
  consist: 'The cars in the train after this phase, by group: tenders (whether they feed this voyage or ride as cargo), freight (cargo cars), sleepers (crew cars), cradles (each carrying a small mover such as a rockhopper), carried movers, enablers (cars that help the voyage itself, such as aeroshells) and modules (cars for the voyage\'s task, such as instrument pods). Click for the individual cars.',
  left: 'Voyage propellant left: what the voyage\'s own movers can burn. Fuel aboard for anyone else (a cargo tender, a carried mover\'s tanks) is cargo and shows in the mass breakdown instead. Shown by type, after this phase.',
  notes: 'What happened: stay operations as carried out, aerocapture, waits for launch windows and scrubs. Orders shown in the warning colour are best cases: this run moves less (for example the car arrives empty), so they show the most the order could move.',
};

export default function App() {
  const [game, setGame] = useState<Game>(STARTER);
  const [loadMsg, setLoadMsg] = useState<string>('Starter scenario loaded.');
  const [dumps, setDumps] = useState(true);
  const [realMode, setRealMode] = useState<RealMode>('today');
  const [options, setOptions] = useState<Options>(loadOptions);
  useEffect(() => {
    applyTheme(options.theme);
    saveOptions(options);
    if (options.theme !== 'system') return;
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const follow = () => applyTheme('system');
    mq?.addEventListener('change', follow);
    return () => mq?.removeEventListener('change', follow);
  }, [options]);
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

  /** Notes are saved with the voyage; an example voyage becomes a draft in the plans. */
  function saveNotes(v: Voyage, notes: string) {
    const saved = { ...structuredClone(v), notes: notes || undefined };
    const i = game.plans.voyages.findIndex(x => x.id === v.id);
    const list = [...game.plans.voyages];
    if (i >= 0) list[i] = saved; else list.push(saved);
    setGame({ ...game, plans: { ...game.plans, voyages: list } });
    setSelected(i >= 0 ? i : list.length - 1);
    setLoadMsg(i >= 0 ? `Saved notes for ${v.id}.` : `Saved notes; ${v.id} is now a draft in your plans.`);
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
        <div>
          <h1>Rocketspotting</h1>
          <p className="sub">Milestones 1–2: data layer and level-0 voyage walk</p>
        </div>
        <div className="header-buttons">
          <HelpMenu catalog={effective.catalog} />
          <OptionsMenu options={options} onChange={setOptions} />
        </div>
      </header>

      <section className="bar">
        <label className="btn">Load save or mod… <input type="file" accept=".json" multiple hidden onChange={e => onFiles(e.target.files)} /></label>
        <button onClick={save}>Download save</button>
        <button onClick={() => { setGame(STARTER); setLoadMsg('Starter scenario loaded.'); }}>Reset to starter</button>
        <label><input type="checkbox" checked={dumps} onChange={e => setDumps(e.target.checked)} /> Include hypothetical fuel dumps</label>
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
              <VoyageNotes notes={v.notes} onSave={text => saveNotes(v, text)} />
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
              {(() => {
                const now = effective.snapshot.now_d;
                const t0 = w.rows.find(r => r.kind !== 'stay')?.day ?? w.rows[0]?.day ?? now;
                const last = w.rows[w.rows.length - 1];
                const finalStay = last ? (last.kind === 'stay' ? last.day : last.day + last.durationD) : t0;
                const firstScrub = w.rows.findIndex(r => r.scrub);
                const abbr = (id: string) => effective.catalog.cargo_types.find(c => c.id === id)?.abbr ?? id;
                const both = (d: number) => `${fromToday(d, now)} (${calendarDate(d, epoch)})`;
                return <>
                  <MoverLine voyage={v} catalog={effective.catalog} />
                  <p className="muted">Δv <Dv own={w.totals.dvOwn} ext={w.totals.dvExt} /> km/s · propellant {Object.entries(w.totals.propUsedBy).map(([k, q]) => `${fmtMass(q)} ${abbr(k)}`).join(' + ') || '0 t'}</p>
                  <p className="muted">Departs {both(t0)} · {last?.kind === 'flyby' ? last.label.replace(/^fly/, 'flies') : 'reaches its final stay'} {firstScrub >= 0 ? '≥ ' : ''}{both(finalStay)} · {days(finalStay - t0)} under way{last?.kind === 'flyby' ? ' · one-way' : ''}</p>
                  <table>
                    <thead><tr>
                      <Th tip={TIPS.mission}>Mission time</Th>
                      <Th tip={TIPS.phase}>Phase</Th>
                      <Th tip={TIPS.ends}><button className="link" onClick={() => setRealMode(realMode === 'today' ? 'date' : 'today')}>Ends</button></Th>
                      <Th tip={TIPS.dv}>Δv</Th>
                      <Th tip={TIPS.prop}>Prop used</Th><Th tip={TIPS.mass}>Mass after</Th><Th tip={TIPS.consist}>Consist</Th>
                      <Th tip={TIPS.left}>Prop left</Th><Th tip={TIPS.notes}>Notes</Th>
                    </tr></thead>
                    <tbody>{w.rows.map((r, k) => {
                      // Green line: the official start (end of the opening stay). Warning line: the end,
                      // above the closing row of a loop, or at the bottom of a one-way voyage.
                      const n = w.rows.length;
                      const lines = [
                        k === 0 && r.kind === 'stay' && n > 1 ? 'line-start' : '',
                        v.closing === 'opening' ? (k === n - 2 ? 'line-end' : '') : (k === n - 1 ? 'line-end' : ''),
                      ].filter(Boolean).join(' ');
                      return <tr key={k} className={[r.kind, r.scrub ? 'scrub' : '', lines].filter(Boolean).join(' ')}>
                      <td>{k === 0 && r.kind === 'stay' && w.rows.length > 1
                        ? <Hint tip={prepTip(r, t0, v)}>prep</Hint>
                        : missionTime(r.day, t0)}</td>
                      <td>{r.label}{r.durationD ? <span className="muted"> ({days(r.durationD)})</span> : null}</td>
                      <td>{firstScrub >= 0 && k >= firstScrub ? '≥ ' : ''}{realTime(r.day + r.durationD, realMode, now, epoch)}</td>
                      <td><Dv own={r.dvOwn} ext={r.dvExt} /></td><td><Tonnes by={r.propUsedBy} abbr={abbr} /></td>
                      <td><ClickTip label={fmtMass(r.massAfter)}><MassBreakdown parts={r.massParts} /></ClickTip></td>
                      <td><Consist cars={r.consist} catalog={effective.catalog} /></td>
                      <td><Tonnes by={r.propLeft} abbr={abbr} /></td>
                      <td>{r.bestCase && <span className="bestcase" title="Best case: on this run there is less aboard. This is the most the order could move.">{r.bestCase.join('; ')}</span>}{r.bestCase && r.notes.length ? '; ' : ''}{r.notes.join('; ')}</td>
                    </tr>;
                    })}</tbody>
                  </table>
                </>;
              })()}
            </>;
          })()}
        </div>
      </section>
    </main>
  );
}
