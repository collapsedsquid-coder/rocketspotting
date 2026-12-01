import { useEffect, useState } from 'react';
import type { Catalog, CarType, MoverClass } from '../data/schema';
import { DRIVE_TAGS, MOVER_CATEGORIES } from '../data/schema';
import { fmtMass } from '../format';

// Help: a small glossary of the terms the app actually uses, and an encyclopedia whose only section
// so far is Propelled Stock, every mover and car in the loaded catalog.

const GLOSSARY: [string, string][] = [
  ['Mover', 'The rocket that flies a voyage: the locomotive of the train. It has one or more drives (thruster modes), its own tanks, and a limit on how many cars it can pull. Several movers can push one train together.'],
  ['Car', 'Anything a mover pulls: tenders, freight, sleepers, cradles, enablers and modules. Cars can be coupled and left behind at stays.'],
  ['Consist', 'The train as assembled: its movers and the cars behind them, in order. It can change at each stay.'],
  ['Propelled stock', 'Every kind of mover and car there is, the space version of a railway\'s rolling stock. Listed in the Encyclopedia.'],
  ['Tender', 'A car holding propellant. It feeds the movers if they can burn what it holds; otherwise it is carried as cargo.'],
  ['Freight', 'Cars that carry cargo: bulk cars, cryo tanks, ore pods, parcel cars.'],
  ['Sleeper', 'A car with berths for crew on the long trips between worlds.'],
  ['Cradle', 'A car that carries a small mover, such as a rockhopper, so cargo and people can move between the train and that mover on site without docking.'],
  ['Enabler', 'A car that helps the voyage itself but carries nothing and burns nothing: an aeroshell for braking in an atmosphere, and later things like radiation shields.'],
  ['Module', 'A car for the voyage\'s task rather than the voyage itself: an instrument pod, later survey imagers and mining rigs.'],
  ['Voyage', 'A movers\' itinerary: a setup, then a chain of legs that closes with a stay. A repeating voyage closes where it starts, and that closing stay resets the train for the next run; a one-way voyage may end in a flyby instead.'],
  ['Leg', 'One edge between two places: the stays at either end plus the burns and the transfer between them.'],
  ['Stay', 'Time at a place: loading, unloading, refuelling, coupling and leaving cars, or just waiting for a launch window.'],
  ['Setup', 'Every voyage starts with one: done once, before the first run, and never repeated. Filling up from cold, coupling cars that stay on, loading for the first leg, moving locally to where the voyage starts. It starts and ends with a stay, and its last stay is the first run\'s prep. Stays and local moves only; bringing a train from another planet\'s system takes a separate voyage. Later runs of a repeating voyage skip it: their prep is the closing stay.'],
  ['Prep', 'The stay before the official start of a run: on the first run the setup\'s last stay, on later runs the closing stay where the last run ended. Hover it to see how much is loading and how much is cycle wait for the launch window.'],
  ['Mission time', 'T+ days from departure, the end of the prep stay.'],
  ['Δv', 'Change in velocity, in km/s. Shown as own + external: what the movers burn with their own drives, plus (in green) what something outside the train provides, such as aerocapture now and assists later.'],
  ['Aerocapture', 'Braking in a planet\'s atmosphere behind an aeroshell instead of with the engines.'],
  ['Corrections', 'Small course-correction burns on every interplanetary transit. They cost less with a more accurate drive.'],
  ['Accuracy', 'How precisely a drive can be steered. Lower-thrust drives are usually more accurate; corrections are divided by it.'],
  ['Spiral', 'A slow, low-thrust climb or descent on an ion drive or sail. A heavy train on a weak drive spirals slowly.'],
  ['Flyby', 'Passing a body without stopping. For now a flyby can only end a one-way voyage, which then ends in an escape.'],
  ['Escape', 'How a flyby ending is shown: the train passes the body and leaves for good. Nothing is reported after it, since it is gone.'],
  ['Hardware check', 'Can the train make the voyage at all, if every refuel and load gets what it asks for? A problem here blocks the plan.'],
  ['Stock check', 'The same voyage against what is actually in stock today. A fuel shortfall means a leg will scrub; a cargo shortfall just means less is carried.'],
  ['Scrub', 'A leg held at its stay until it has the propellant to reach its next stay. It then leaves at the next launch window.'],
  ['Hypothetical', 'An idea recorded in the world (a depot, a route, a vehicle) that doesn\'t exist yet. Plans that use one can be drafted but not activated.'],
];

const tonnes = (t?: number) => (t === undefined ? '' : fmtMass(t));
const thrust = (kn?: number) => (kn === undefined ? '' : kn >= 1 ? `${kn.toLocaleString('en-US')} kN` : `${+(kn * 1000).toPrecision(3)} N`);

function MoverEntry({ m, catalog }: { m: MoverClass; catalog: Catalog }) {
  const abbr = (id?: string) => { const ct = id ? catalog.cargo_types.find(c => c.id === id) : undefined; return ct?.abbr || ct?.name || id; };
  return <div className="entry">
    <h4>{m.name}{m.category && <span className="mover-cat"> {m.category}</span>}{m.hypothetical ? <span className="warn"> · hypothetical</span> : null}</h4>
    <p className="muted">{tonnes(m.dry_t)} dry · {m.max_cars === 0 ? 'pulls no cars' : `pulls up to ${m.max_cars} car${m.max_cars === 1 ? "" : "s"}`}</p>
    {m.modes.length > 0 && <table className="drives">
      <thead><tr><th>Drive</th><th>Propellant</th><th className="num">Isp</th><th className="num">Thrust</th><th className="num">Accuracy</th><th>Tank</th><th>Tags</th></tr></thead>
      <tbody>{m.modes.map(md => {
        const tank = !md.propellant ? '—' : md.tank_t ? tonnes(md.tank_t)
          : m.modes.some(o => o.tank_t && (o.tank_propellants ?? [o.propellant]).includes(md.propellant)) ? 'shared' : 'external';
        return <tr key={md.id} className={md.primary ? 'main' : undefined}>
          <td>{md.kind.replace(/_/g, ' ')}{md.core ? ` (${md.core} core)` : ''}</td>
          <td>{md.propellant ? abbr(md.propellant) : '—'}</td>
          <td className="num">{md.isp_s ? `${md.isp_s.toLocaleString('en-US')} s` : '—'}</td>
          <td className="num">{md.thrust_kn ? thrust(md.thrust_kn) : '—'}</td>
          <td className="num">{md.accuracy ?? 1}</td>
          <td title={tank === 'shared' ? 'draws on the tank of another mode that burns the same propellant' : tank === 'external' ? 'no tank aboard: burns from tenders' : undefined}>{tank}</td>
          <td>{[...(md.primary ? ['main'] : []), ...(md.tags ?? [])].map((t, i) => <span key={t} className="tag" title={t === 'main' ? 'the main drive: the one the default plan uses' : DRIVE_TAGS[t] ?? t}>{i ? ', ' : ''}{t}</span>)}</td>
        </tr>;
      })}</tbody>
    </table>}
    {m.hold && <p>Hold: {[m.hold.capacity_persons ? `${m.hold.capacity_persons} seats` : '', m.hold.capacity_t ? tonnes(m.hold.capacity_t) : ''].filter(Boolean).join(', ')}{m.hold.holds?.length ? ` (${m.hold.holds.map(h => catalog.cargo_types.find(c => c.id === h)?.name ?? h).join(', ')})` : ''}</p>}
    {m.aeroshell && <p>Entry shell built in: it can aerocapture and enter an atmosphere without an aeroshell car.</p>}
    {m.build && <p>Built at {(() => { const f = catalog.facility_types.find(x => x.id === m.build!.at)?.name ?? m.build!.at.replace(/_/g, ' '); return `${/^[aeiou]/i.test(f) ? 'an' : 'a'} ${f}`; })()} from {Object.entries(m.build.from).map(([k, q]) => { const ct = catalog.cargo_types.find(c => c.id === k); return ct?.piece_t ? `${q / ct.piece_t === 1 ? 'a' : q / ct.piece_t} ${ct.name ?? k}` : `${tonnes(q)} ${abbr(k)}`; }).join(', ')}</p>}
    {m.note && <p className="note-text">{m.note}</p>}
  </div>;
}

function CarEntry({ c, catalog }: { c: CarType; catalog: Catalog }) {
  const carried = c.carries?.map(id => catalog.mover_classes.find(m => m.id === id)?.name ?? id).join(', ');
  const bits = [
    `${tonnes(c.dry_t)} dry`,
    c.capacity_persons ? `${c.capacity_persons} berths` : '',
    c.capacity_t ? `holds ${tonnes(c.capacity_t)}` : '',
    c.holds?.length ? `of ${c.holds.join(', ')}` : '',
    carried ? `carries a ${carried}` : '',
  ].filter(Boolean);
  return <tr><td>{c.name ?? c.id}</td><td className="muted">{c.kind}</td><td>{bits.join(' · ')}</td></tr>;
}

export function HelpMenu({ catalog }: { catalog: Catalog }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'glossary' | 'encyclopedia'>('glossary');
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [open]);
  return <>
    <button onClick={() => setOpen(true)} aria-haspopup="dialog">? Help</button>
    {open && <div className="help-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="help" role="dialog" aria-label="Help">
        <div className="help-head">
          <div className="tabs">
            <button className={tab === 'glossary' ? 'sel' : ''} onClick={() => setTab('glossary')}>Glossary</button>
            <button className={tab === 'encyclopedia' ? 'sel' : ''} onClick={() => setTab('encyclopedia')}>Encyclopedia</button>
          </div>
          <button onClick={() => setOpen(false)} aria-label="Close">✕</button>
        </div>
        <div className="help-body">
          {tab === 'glossary' && <dl className="glossary">{GLOSSARY.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>}
          {tab === 'encyclopedia' && <>
            <h3>Propelled stock</h3>
            <p className="muted">Every mover and car in the loaded catalog. Loading a mod changes this list.</p>
            <h4 className="section">Movers</h4>
            {[...Object.keys(MOVER_CATEGORIES), ''].map(cat => {
              const ms = catalog.mover_classes.filter(m => (m.category && m.category in MOVER_CATEGORIES ? m.category : '') === cat);
              return ms.length > 0 && <div key={cat || 'other'} className="mover-category">
                <h5>{cat ? cat.charAt(0).toUpperCase() + cat.slice(1) : 'Other'}{cat && <span className="muted"> · {MOVER_CATEGORIES[cat]}</span>}</h5>
                {ms.map(m => <MoverEntry key={m.id} m={m} catalog={catalog} />)}
              </div>;
            })}
            <h4 className="section">Cars</h4>
            <table className="cars"><tbody>{catalog.car_types.map(c => <CarEntry key={c.id} c={c} catalog={catalog} />)}</tbody></table>
          </>}
        </div>
      </div>
    </div>}
  </>;
}
