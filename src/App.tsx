import { useEffect, useMemo, useState } from 'react';
import type { Game, Operation, Voyage } from './data/schema';
import { canManipulate, ownerOf } from './data/schema';
import { serviceVoyage } from './planner/services';
import { applyFiles, isComplete, parseFile, toBundle, LoadError } from './data/load';
import { validate } from './data/validate';
import { L0Model } from './model/l0';
import { addTallies, simulateRun, type SimReport, type Tally } from './sim/run';
import { checkPlan, cargoLabel } from './planner/walk';
import { Consist, Dv, MassBreakdown, Tonnes } from './ui/cells';
import { demoOperations, demoStreams, demoVoyages } from './demo';
import { fmtMass } from './format';
import { ClickTip, Hint, Th } from './ui/Th';
import { OptionsMenu } from './ui/OptionsMenu';
import { GameMenu } from './ui/GameMenu';
import { HelpMenu } from './ui/HelpMenu';
import { VoyageNotes } from './ui/VoyageNotes';
import { StatesView } from './ui/StatesView';
import { Timeline } from './ui/Timeline';
import { CycleRates } from './ui/CycleRates';
import { VoyageOperation } from './ui/VoyageOperation';
import { Atlas } from './ui/Atlas';
import { Requests } from './ui/Requests';
import { StreamView } from './ui/StreamView';
import { ParkedScreen } from './ui/ParkingView';
import { LegPlanner } from './ui/LegPlanner';
import { Sandbox } from './ui/Sandbox';
import { parkedMovers } from './data/stations';
import { checkStream } from './planner/stream';
import { GameCtx } from './ui/game';
import { Linkify, stockText } from './ui/NodeLink';
import { nodeName } from './atlas';
import { href, useRoute } from './ui/route';
import { applyTheme, loadOptions, saveOptions, type Options } from './ui/options';
import { calendarDate, days, fromToday, missionTime, realTime, type RealMode } from './ui/time';
import catalog from '../scenarios/starter/catalog.json';
import world from '../scenarios/starter/world.json';
import plans from '../scenarios/starter/plans.json';
import snapshot from '../scenarios/starter/snapshot.json';

const STARTER = { catalog, world, plans, snapshot } as unknown as Game;

/** "250 kN", or newtons below 1 kN. */
const fmtThrust = (kn: number) => (kn >= 1 ? `${kn.toLocaleString('en-US')} kN` : `${+(kn * 1000).toPrecision(3)} N`);

/** "1 × Liburna · nuclear thermal, Isp 900 s, 250 kN" per mover class. Names will open an encyclopedia entry later. */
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

/** Tip for the prep stay: how long it lasts before departure, and how much of that is waiting. */
function prepTip(r: { day: number; waitD?: number; setup?: boolean }, t0: number, v: Voyage): string {
  const total = t0 - r.day;
  const wait = r.waitD ?? 0;
  const work = total - wait;
  let tip = `${r.setup ? 'The setup\'s last stay' : 'The closing stay, where the last run ended'}: ${days(total)} before departure. `;
  tip += wait > 0
    ? `${days(work)} of loading and preparation, then ${days(wait)} of cycle wait for the next launch window.`
    : 'All of it is loading and preparation, with no wait for a launch window.';
  if (v.repeatable && r.setup) tip += ' On later runs the closing stay does this job instead, and the cycle wait depends on when the train gets back.';
  return tip;
}

// Column tips, kept together so they're easy to improve.
const TIPS = {
  setup: 'Setup: done once, before the first run, and never repeated. It starts and ends with a stay; stays and local moves only.',
  mission: 'Mission time: days after departure (T+), which is the end of the prep stay. Each row shows when its phase starts. The prep stay (the setup\'s last stay, or on later runs the closing stay) shows "prep"; hover it for how long it lasts and why.',
  phase: 'What happens: a stay at a node, a departure or arrival burn, a transit between bodies, or a local hop. The number in brackets is how long it lasts.',
  ends: 'When this phase ends on the first run: time from today (in years beyond two years), or the calendar date. Click the header to switch. A ≥ means a scrub before it will delay it by an unknown amount.',
  dv: 'Change in velocity, in km/s: what the movers burn with their own drives, plus (in green) any provided externally, by something outside the train: aerocapture now, assists later.',
  prop: 'Propellant burned in this phase, in tonnes. It comes from tenders first, in consist order, then from the movers\' tanks.',
  mass: 'Everything moving together after this phase. Click a value for the breakdown: the movers dry, then what it takes to carry each propellant and cargo (cars included), with the payload itself in brackets.',
  consist: 'The cars in the train after this phase, by group: tenders (whether they feed this voyage or ride as cargo), freight (cargo cars), sleepers (crew cars), carried movers (small craft such as a Rockhopper docked on a small coupler, or a mover being delivered), enablers (cars that help the voyage itself, such as aeroshells) and modules (cars for the voyage\'s task, such as instrument pods). Click for the individual cars.',
  left: 'Voyage propellant left: what the voyage\'s own movers can burn. Fuel aboard for anyone else (a cargo tender, a carried mover\'s tanks) is cargo and shows in the mass breakdown instead. Shown by type, after this phase.',
  notes: 'What happened: stay operations as carried out, aerocapture, waits for launch windows and scrubs. Orders shown in the warning colour are best cases: this run moves less (for example the car arrives empty), so they show the most the order could move.',
};

// The voyage's walk is shown as phases and states (StatesView), in Voyages and the Planner alike. The
// old flat table is retired but kept here, switched off, in case it's wanted back.
const SHOW_TABLE = false;

export default function App() {
  const route = useRoute();
  const screen = route[0] === 'atlas' ? 'atlas' : route[0] === 'requests' ? 'requests' : route[0] === 'parked' ? 'parked' : route[0] === 'voyages' ? 'planner' : route[0] === 'sandbox' ? 'sandbox' : 'legs';
  const [game, setGame] = useState<Game>(STARTER);
  const [loadMsg, setLoadMsg] = useState<string>('Starter scenario loaded.');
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
  const [selected, setSelectedVoyage] = useState(0);
  // A stream picked instead of a voyage (an index into streams), or none.
  const [streamSel, setStreamSel] = useState<number | undefined>();
  const setSelected = (i: number) => { setStreamSel(undefined); setSelectedVoyage(i); };
  const pickStream = (i: number) => setStreamSel(i);
  const [view, setView] = useState<'stock' | 'hardware'>('stock');
  const [run, setRun] = useState<'first' | 'later'>('first');
  // The phase picked on the timeline (a walk row index), highlighted in the view below.
  const [picked, setPicked] = useState<number | undefined>();
  useEffect(() => setPicked(undefined), [selected, run, view]);
  const pick = (row: number) => {
    setPicked(row);
    requestAnimationFrame(() => document.querySelector(`[data-rows~="${row}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  };

  const effective = game; // the game the screens see (hypothetical fuel dumps are no longer added)
  // Dev tool: simulated runs change the world in memory only; Reset puts it back as it was before the first.
  const [sim, setSim] = useState<{ base: Game; runs: number; debt: { cargo: Tally; cars: Tally }; excess: { cargo: Tally; cars: Tally }; last?: SimReport } | null>(null);
  const simulate = (v: Voyage) => {
    const n = (sim?.runs ?? 0) + 1;
    const { game: next, report } = simulateRun(game, new L0Model(game.world), v, n);
    setSim({ base: sim?.base ?? game, runs: n, last: report,
      debt: { cargo: addTallies(sim?.debt.cargo ?? {}, report.debt.cargo), cars: addTallies(sim?.debt.cars ?? {}, report.debt.cars) },
      excess: { cargo: addTallies(sim?.excess.cargo ?? {}, report.excess.cargo), cars: addTallies(sim?.excess.cars ?? {}, report.excess.cars) } });
    setGame(next);
  };
  const resetSim = () => { if (sim) setGame({ ...game, snapshot: sim.base.snapshot, plans: { ...game.plans, parks: sim.base.plans.parks } }); setSim(null); };
  const issues = useMemo(() => validate(effective), [effective]);
  // Services show as the voyage their first train runs (id "service/train").
  const services = effective.plans.services ?? [];
  const serviceOf = (v: Voyage) => services.find(sv => v.id.startsWith(`${sv.id}/`));
  const voyages = useMemo(() => {
    const saved = effective.plans.voyages;
    return [...saved, ...(effective.plans.services ?? []).map(sv => serviceVoyage(sv)), ...demoVoyages().filter(d => !saved.some(v => v.id === d.id))];
  }, [effective]);
  /** A change to a service shown as a voyage: its notes and operation go on the service, its status on the train. */
  function saveService(v: Voyage, patch: { notes?: string; operation?: string; status?: Voyage['status'] }, what: string) {
    const sv = serviceOf(v)!, tid = v.id.slice(sv.id.length + 1);
    const next = { ...structuredClone(sv), ...('notes' in patch ? { notes: patch.notes } : {}), ...('operation' in patch ? { operation: patch.operation } : {}),
      trains: sv.trains.map(t => (t.id === tid && patch.status ? { ...t, status: patch.status } : t)) };
    setGame({ ...game, plans: { ...game.plans, services: (game.plans.services ?? []).map(x => (x.id === sv.id ? next : x)) } });
    setLoadMsg(`Saved ${what} for the service ${sv.id}.`);
  }
  const streams = useMemo(() => {
    const saved = effective.plans.streams;
    return [...saved, ...demoStreams().filter(d => !saved.some(s => s.id === d.id))];
  }, [effective]);
  const parked = useMemo(() => parkedMovers(effective), [effective]);
  const check = useMemo(() => {
    const v = voyages[selected];
    if (!v) return null;
    // With the example streams too, so a voyage can pick up pods from one.
    const withStreams = { ...effective, plans: { ...effective.plans, streams } };
    try { return checkPlan(withStreams, new L0Model(effective.world), v); }
    catch (e) { return { error: (e as Error).message }; }
  }, [effective, voyages, streams, selected]);

  function store(v: Voyage, status: Voyage['status']) {
    if (!canManipulate(v)) { setLoadMsg(`${v.id} belongs to ${ownerOf(v)}: you can't change it.`); return; }
    if (serviceOf(v)) { saveService(v, { status }, `the train's status (${status})`); return; }
    // Under way, the only change is to stop repeating.
    if (v.status !== 'draft' && game.plans.voyages.some(x => x.id === v.id) && !(v.status === 'active' && status === 'suspended')) { setLoadMsg(`${v.id} is under way: it can't be changed or called back.`); return; }
    const saved = { ...structuredClone(v), status };
    const list = game.plans.voyages.filter(x => x.id !== v.id);
    setGame({ ...game, plans: { ...game.plans, voyages: [...list, saved] } });
    setSelected(list.length);
    setLoadMsg(status === 'active' ? `Activated ${v.id}.` : status === 'suspended' ? `${v.id} won't repeat: it parks after this run.` : `Saved ${v.id} as a draft.`);
  }

  /** Notes are saved with the voyage; an example voyage becomes a draft in the plans. */
  /** Notes and the operation are saved with the voyage; an example voyage becomes a draft in the plans. */
  function saveField(v: Voyage, patch: Partial<Voyage>, what: string) {
    if (!canManipulate(v)) { setLoadMsg(`${v.id} belongs to ${ownerOf(v)}: you can't change it.`); return; }
    if (serviceOf(v)) { saveService(v, patch, what); return; }
    const saved = { ...structuredClone(v), ...patch };
    const i = game.plans.voyages.findIndex(x => x.id === v.id);
    const list = [...game.plans.voyages];
    if (i >= 0) list[i] = saved; else list.push(saved);
    setGame({ ...game, plans: { ...game.plans, voyages: list } });
    setSelected(i >= 0 ? i : list.length - 1);
    setLoadMsg(i >= 0 ? `Saved ${what} for ${v.id}.` : `Saved ${what}; ${v.id} is now a draft in your plans.`);
  }
  const saveNotes = (v: Voyage, notes: string) => saveField(v, { notes: notes || undefined }, 'notes');
  const saveOperation = (v: Voyage, op: string) => saveField(v, { operation: op || undefined }, 'the operation');
  // The voyage list can be narrowed to one operation ('' = voyages with none; undefined = all).
  const [opFilter, setOpFilter] = useState<string | undefined>();
  // Operations: the saved ones, then the examples', then any named only on a voyage.
  const opDefs = useMemo(() => {
    const out = new Map<string, Operation>();
    for (const o of [...demoOperations(), ...(game.plans.operations ?? [])]) out.set(o.name, o);
    for (const v of voyages) if (v.operation && !out.has(v.operation)) out.set(v.operation, { name: v.operation });
    for (const p of game.plans.parks ?? []) if (p.operation && !out.has(p.operation)) out.set(p.operation, { name: p.operation });
    return out;
  }, [game, voyages]);
  const operations = useMemo(() => [...opDefs.keys()].sort(), [opDefs]);
  /** A parked mover's operation lives on its park; a mover with no park gets one. Parks can change at any time. */
  function saveParkOperation(mover: string, op: string) {
    const m = game.snapshot.movers.find(x => x.id === mover);
    if (!m || !canManipulate(m)) { setLoadMsg(`${mover} belongs to ${m ? ownerOf(m) : 'someone else'}: you can't change it.`); return; }
    const parks = [...(game.plans.parks ?? [])];
    const i = parks.findIndex(p => p.mover === mover);
    const base = i >= 0 ? parks[i] : { id: `${mover}_park`, mover };
    const next = { ...base, operation: op || undefined };
    if (i >= 0) parks[i] = next; else parks.push(next);
    setGame({ ...game, plans: { ...game.plans, parks } });
    setLoadMsg(`Saved the operation for ${mover}.`);
  }
  function saveOperationDescription(name: string, description: string) {
    const list = (game.plans.operations ?? []).filter(o => o.name !== name);
    list.push({ name, ...(description ? { description } : {}) });
    setGame({ ...game, plans: { ...game.plans, operations: list } });
    setLoadMsg(`Saved the description of ${name}.`);
  }

  function activate(v: Voyage) {
    if (!check || 'error' in check || !check.activatable) return;
    const parts = [
      check.fuelWarnings.length ? `Not enough fuel at a stop with today's stock (those legs will scrub and wait for fuel):\n${check.fuelWarnings.join('\n')}` : '',
      check.lossWarnings.length ? `Cargo that can't be stored and would be lost:\n${check.lossWarnings.join('\n')}` : '',
    ].filter(Boolean);
    if (check.status === 'confirm' && !window.confirm(`${parts.join('\n\n')}\n\nActivate anyway?`)) return;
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
    <GameCtx.Provider value={effective}>
    <main>
      <header>
        <div>
          <h1>Rocketspotting</h1>
          <p className="sub">Milestones 1–2: data layer and level-0 voyage walk</p>
          <nav className="tabs">
            {/* In the code the planner is still 'legs' (LegPlanner) and the voyages screen 'planner'. */}
            <a href={href()} className={screen === 'legs' ? 'sel' : ''}>Planner</a>
            <a href={href('voyages')} className={screen === 'planner' ? 'sel' : ''}>Voyages</a>
            <a href={href('parked')} className={screen === 'parked' ? 'sel' : ''}>Parked</a>
            <a href={href('atlas')} className={screen === 'atlas' ? 'sel' : ''}>Atlas</a>
            <a href={href('requests')} className={screen === 'requests' ? 'sel' : ''}>Requests</a>
          </nav>
        </div>
        <div className="header-buttons">
          <GameMenu onFiles={onFiles} onSave={save} onReset={() => { setGame(STARTER); setLoadMsg('Starter scenario loaded.'); }} />
          <HelpMenu catalog={effective.catalog} world={effective.world} snapshot={effective.snapshot} />
          <OptionsMenu options={options} onChange={setOptions} />
        </div>
      </header>

      <p className="msg">{loadMsg}</p>

      {screen === 'sandbox' ? <Sandbox />
      : screen === 'legs' ? <LegPlanner onSaveVoyage={v => {
        setGame({ ...game, plans: { ...game.plans, voyages: [...game.plans.voyages, v] } });
        setLoadMsg(`Saved ${v.id} as a ${v.movers.length ? 'draft voyage' : 'pseudovoyage (no consist)'}: open it in Voyages.`);
      }} onSaveService={sv => {
        setGame({ ...game, plans: { ...game.plans, services: [...(game.plans.services ?? []), sv] } });
        setLoadMsg(`Saved ${sv.id} as a service with one train (${sv.trains[0].id}): open it in Voyages.`);
      }} existingIds={[...game.plans.voyages.map(v => v.id), ...(game.plans.services ?? []).map(sv => sv.id)]}
        dev={options.devTools ? { simulate, reset: resetSim, state: sim } : undefined} />
      : screen === 'parked' ? <ParkedScreen route={route.slice(1)} parks={parked} operations={operations} opFilter={opFilter} setOpFilter={setOpFilter}
        opDescription={op => opDefs.get(op)?.description} onSaveOperation={saveParkOperation} onSaveDescription={saveOperationDescription} />
      : screen === 'atlas' ? <Atlas route={route.slice(1)} /> : screen === 'requests' ? <Requests route={route.slice(1)} voyages={voyages} onOpenVoyage={setSelected} /> : <>
      <section>
        <h2>Validation <span className={errors.length ? 'bad' : 'good'}>{errors.length} errors</span> <span className="muted">{warnings.length} warnings</span></h2>
        {issues.length > 0 && <ul className="issues">{issues.map((i, k) => <li key={k} className={i.level}><code>{i.where}</code> {i.message}</li>)}</ul>}
      </section>

      <section className="split">
        <nav>
          <h2>Deployed</h2>
          {operations.length > 0 && <label className="op-filter">Operation <select value={opFilter ?? '*'} onChange={e => setOpFilter(e.target.value === '*' ? undefined : e.target.value)}>
            <option value="*">all</option>
            {operations.map(o => <option key={o} value={o}>{o}</option>)}
            <option value="">none</option>
          </select></label>}
          {streams.length > 0 && <p className="muted nav-head">Voyages</p>}
          {voyages.map((v, i) => opFilter !== undefined && (v.operation ?? '') !== opFilter ? null : <button key={v.id + i} className={i === selected && streamSel === undefined ? 'sel' : ''} onClick={() => setSelected(i)}>{v.id}{serviceOf(v) ? <span className="muted"> · service · {v.status}</span> : game.plans.voyages.some(x => x.id === v.id) ? <span className="muted"> · {v.status}</span> : <span className="muted"> · example</span>}{!canManipulate(v) && <span className="muted"> · {ownerOf(v)}</span>}</button>)}
          {streams.length > 0 && <p className="muted nav-head">Streams</p>}
          {streams.map((st, i) => opFilter !== undefined && (st.operation ?? '') !== opFilter ? null : <button key={st.id} className={i === streamSel ? 'sel' : ''} onClick={() => pickStream(i)}>{st.id}{game.plans.streams.some(x => x.id === st.id) ? null : <span className="muted"> · example</span>}</button>)}
        </nav>
        <div className="walk">
          {streamSel !== undefined && streams[streamSel] && <StreamView s={streams[streamSel]} c={checkStream(effective, streams[streamSel], voyages)} />}
          {streamSel === undefined && check && 'error' in check && <p className="bad">{check.error}</p>}
          {streamSel === undefined && check && !('error' in check) && (() => {
            const v = voyages[selected];
            const src = run === 'later' && check.later ? check.later : check;
            const w = view === 'stock' ? src.stock : src.hardware;
            const badge = check.status === 'blocked' ? <span className="bad">blocked</span>
              : check.status === 'confirm' ? <span className="warn">{check.fuelWarnings.length ? 'will scrub' : 'cargo at risk'}: needs confirmation</span>
              : <span className="good">ready</span>;
            return <>
              <h2>{v.id} {badge} {check.hypotheticals.length > 0 && <span className="warn">· draft only (hypotheticals)</span>} <span className="muted">· {v.status}</span></h2>
              {!canManipulate(v) && <p className="warn">Owned by {ownerOf(v)}: you can see and check it, but only they can change or activate it.</p>}
              <VoyageOperation operation={v.operation} description={v.operation ? opDefs.get(v.operation)?.description : undefined} known={operations} readOnly={!canManipulate(v)}
                onSave={op => saveOperation(v, op)} onSaveDescription={d => v.operation && saveOperationDescription(v.operation, d)} />
              <VoyageNotes notes={v.notes} onSave={text => saveNotes(v, text)} readOnly={!canManipulate(v)} />
              {/* Reserved: where a voyage under way is followed, once time runs in the game. */}
              <div className="voyage-now">
                <h3>Now</h3>
                <p className="muted">{v.status === 'draft' ? 'Not under way: a draft.' : 'Under way.'} Once time runs in the game, this is where you follow a voyage: where the train is, what it carries, how much propellant is left and what comes next. Nothing is tracked yet.</p>
              </div>
              {check.hardwareProblems.length > 0 && <><h3>Can't fly (blocks activation)</h3><ul className="issues">{check.hardwareProblems.map((p, k) => <li key={k} className="error"><Linkify text={p} /></li>)}</ul></>}
              {check.fuelWarnings.length > 0 && <><h3>Will scrub with today's stock</h3><ul className="issues">{check.fuelWarnings.map((p, k) => <li key={k} className="warning"><Linkify text={p} /></li>)}</ul></>}
              {check.lossWarnings.length > 0 && <><h3>Cargo at risk</h3><ul className="issues">{check.lossWarnings.map((p, k) => <li key={k} className="warning"><Linkify text={p} /></li>)}</ul></>}
              {check.advisories.length > 0 && <><h3>Advice</h3><ul className="issues">{check.advisories.map((p, k) => <li key={k} className="note"><Linkify text={p} /></li>)}</ul></>}
              {check.cargoNotes.length > 0 && <><h3>Less cargo than asked</h3><ul className="issues">{check.cargoNotes.map((p, k) => <li key={k} className="note"><Linkify text={p} /></li>)}</ul></>}
              {check.hypotheticals.length > 0 && <p className="warn">Hypothetical: {check.hypotheticals.join('; ')}</p>}
              <div className="bar">
                {v.status === 'draft' ? <>
                <button disabled={!canManipulate(v)} onClick={() => store(v, 'draft')}>Save as draft</button>
                <button disabled={!check.activatable || !canManipulate(v)} onClick={() => activate(v)} title={!canManipulate(v) ? `Owned by ${ownerOf(v)}` : check.activatable ? '' : check.status === 'blocked' ? 'Fix the problems first' : 'Uses hypothetical entities'}>Activate</button>
                {/* Reserved, not working yet: sending a draft back to the Planner, and setting it going. */}
                <button className="reserved" disabled title="Not yet: the Planner can't open a voyage yet">Edit in Planner</button>
                <button className="reserved" disabled title="Not yet: nothing sets a voyage going until time runs in the game">Go</button>
                </> : <>
                {/* Once under way a voyage is out of your hands: the only order left is not to go out again. */}
                {v.status === 'active' && v.repeatable && <button disabled={!canManipulate(v)} onClick={() => store(v, 'suspended')} title="Finish the current run, then park at the closing stay">Don't repeat</button>}
                <span className="muted">{v.status === 'suspended' ? 'Finishing its last run, then parks' : 'Under way: it can no longer be changed'}</span>
                </>}
                <label>Walk with <select value={view} onChange={e => setView(e.target.value as 'stock' | 'hardware')}>
                  <option value="stock">today's stock</option><option value="hardware">full stock (hardware check)</option>
                </select></label>
                {check.later && <label>Run <select value={run} onChange={e => setRun(e.target.value as 'first' | 'later')}>
                  <option value="first">first run (with setup)</option><option value="later">later runs</option>
                </select></label>}
              </div>
              {(() => {
                const now = effective.snapshot.now_d;
                const open = w.rows.findIndex(r => r.prep); // the stay before the first departure
                const endRow = (() => { const k = w.rows.findIndex(r => r.closing || r.marker || r.kind === 'escape'); return k === -1 ? w.rows.length : k; })();
                const t0 = w.rows.find((r, k) => k > open && r.kind !== 'stay')?.day ?? w.rows[0]?.day ?? now;
                const last = w.rows[w.rows.length - 1];
                const finalStay = last ? (last.kind === 'stay' ? last.day : last.day + last.durationD) : t0;
                const firstScrub = w.rows.findIndex(r => r.scrub);
                const abbr = (id: string) => cargoLabel(effective.catalog, id);
                const both = (d: number) => `${fromToday(d, now)} (${calendarDate(d, epoch)})`;
                return <>
                  <MoverLine voyage={v} catalog={effective.catalog} />
                  <p className="muted">Δv <Dv own={w.totals.dvOwn} ext={w.totals.dvExt} strong /> km/s · propellant {Object.entries(w.totals.propUsedBy).map(([k, q]) => `${fmtMass(q)} ${abbr(k)}`).join(' + ') || '0 t'}</p>
                  <p className="muted">Departs {both(t0)} · {last?.kind === 'escape' ? last.label.replace(/^escape/, 'escapes') : 'reaches its final stay'} {firstScrub >= 0 ? '≥ ' : ''}{both(finalStay)} · <strong className="key-stat">{days(finalStay - t0)}</strong> under way{last?.kind === 'escape' ? ' · one-way' : ''}</p>
                  {Object.entries(w.flows).map(([node, f]) => {
                    const list = (m: Record<string, number>) => Object.entries(m).map(([k, q]) => stockText(effective, k, q)).join(', ');
                    return <p key={node} className="hypo flows">{nodeName(effective.world, node)} (hypothetical, unlimited): {run === 'later' && check.later ? 'each later run' : 'this run'}
                      {Object.keys(f.takes).length > 0 && <> takes <strong>{list(f.takes)}</strong></>}
                      {Object.keys(f.takes).length > 0 && Object.keys(f.gives).length > 0 && ' and'}
                      {Object.keys(f.gives).length > 0 && <> receives <strong>{list(f.gives)}</strong></>}
                    </p>;
                  })}
                  {check.later && <CycleRates w={check.later.hardware} />}
                  <Timeline rows={w.rows} selected={picked} onSelect={pick} />
                  {!SHOW_TABLE
                    ? <StatesView w={w} t0={t0} now={now} epoch={epoch} realMode={realMode} setRealMode={setRealMode} abbr={abbr} catalog={effective.catalog} selected={picked} onSelect={setPicked} />
                    : <>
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
                      // Green line: the official start (end of the prep stay). Amber line: the end of the run,
                      // just before the closing stay, the escape, or a later run's return to the start.
                      const n = w.rows.length;
                      const lines = [
                        k === open && n > open + 1 ? 'line-start' : '',
                        k === endRow - 1 ? 'line-end' : '',
                      ].filter(Boolean).join(' ');
                      const strip = r.kind === 'escape' ? 'escape' : r.kind === 'departure' || r.kind === 'arrival' ? 'burn' : r.kind === 'transit' ? 'transit' : r.setup && !r.prep ? 'setup' : r.kind === 'local' ? 'local' : 'stay';
                      return <tr key={k} data-rows={` ${k} `} onClick={() => setPicked(k)} className={[r.kind, `strip-${strip}`, r.setup ? 'setup' : '', r.scrub || r.waits ? 'scrub' : '', r.short ? 'short' : '', lines, k === picked ? 'selected' : ''].filter(Boolean).join(' ')}>
                      <td>{r.prep ? <Hint tip={prepTip(r, t0, v)}>prep</Hint>
                        : r.setup ? <Hint tip={TIPS.setup}>setup</Hint>
                        : missionTime(r.day, t0)}</td>
                      <td><Linkify text={r.label.replace(/^setup /, '')} />{r.durationD ? <span className="muted"> ({days(r.durationD)})</span> : null}</td>
                      <td>{firstScrub >= 0 && k >= firstScrub ? '≥ ' : ''}{realTime(r.day + r.durationD, realMode, now, epoch)}</td>
                      <td><Dv own={r.dvOwn} ext={r.dvExt} /></td><td><Tonnes by={r.propUsedBy} abbr={abbr} /></td>
                      {r.kind === 'escape' ? <><td /><td /><td /></> /* gone: no manifest after the escape */ : <>
                      <td><ClickTip label={fmtMass(r.massAfter)}><MassBreakdown parts={r.massParts} cats={r.massCats} /></ClickTip></td>
                      <td><Consist cars={r.consist} catalog={effective.catalog} /></td>
                      <td><Tonnes by={r.propLeft} abbr={abbr} /></td></>}
                      <td>{r.bestCase && <span className="bestcase" title="Best case: on this run there is less aboard. This is the most the order could move.">{r.bestCase.join('; ')}</span>}{r.bestCase && r.notes.length ? '; ' : ''}<Linkify text={r.notes.join('; ')} /></td>
                    </tr>;
                    })}</tbody>
                  </table>
                    </>}
                </>;
              })()}
            </>;
          })()}
        </div>
      </section>
      </>}
    </main>
    </GameCtx.Provider>
  );
}
