import { useEffect, useState } from 'react';
import { couplerCounts, sizeLabel } from '../data/couplers';
import type { Catalog, CarType, FacilityType, MoverClass, World, Snapshot } from '../data/schema';
import { DRIVE_FUNCTIONS, DRIVE_TAGS, MOVER_CATEGORIES, couplersOf, sortMovers } from '../data/schema';
import { fmtMass } from '../format';

// Help: a small glossary of the terms the app actually uses, and an encyclopedia of the loaded
// catalog: Propelled Stock (every mover and car) and Facilities (every kind of structure).

const GLOSSARY: [string, string][] = [
  ['Mover', 'The rocket that flies a voyage: the locomotive of the train. It has one or more drives (thruster modes), its own tanks, and a limit on how many cars it can pull. Several movers can push one train together.'],
  ['Car', 'Anything a mover pulls: tenders, freight, sleepers, enablers and modules, and small craft docked on small couplers. Cars can be coupled and left behind at stays.'],
  ['Coupler', 'The docking collar that joins a car to a mover rigidly enough that it won\'t twist off under thrust. Sizes: small (landers and other small craft, and small tenders), standard (nearly everything), large (stations\' cars) and extra-large (found only on stations, the Acacia: more scaffold than collar, for structures too big to move). A car\'s size is how it is built to be held, not its mass: a light module can need a wide collar. A few couplers are hybrids that take either of two sizes (the Isambard\'s, any of three), which is tricky to build and so rare. Hardpoints are, by the rules, a fourth and extra-small size of coupler.'],
  ['Hardpoint', 'An extra-small coupler: by the rules a coupler size, built with the same technology, and still a hard point: like any coupler it locks what it holds into the structure, not just docks it, though at that size the power and propellant hookups matter more. Nobody but a pedant calls it a coupler or counts it among a mover\'s couplers. Probes mount on hardpoints, and so do their modules and microtenders. Most movers have a few: tugs, slugs and the Isambard two, long-haulers four, the Cherepanov six, stations six or twelve.'],
  ['Consist', 'The train as assembled: its movers and the cars behind them, in order. It can change at each stay.'],
  ['Propelled stock', 'Every kind of mover and car there is, the space version of a railway\'s rolling stock. Listed in the Encyclopedia.'],
  ['Tender', 'A car holding propellant. It feeds the movers if they can burn what it holds; otherwise it is carried as cargo.'],
  ['Freight', 'Cars that carry cargo: bulk cars, cryo tanks, ore pods, parcel cars.'],
  ['Sleeper', 'A car with berths for crew on the long trips between worlds.'],
  ['Small craft', 'A small mover, such as a Rockhopper or an Isopod, that rides docked on a small coupler of a ship or station and flies off it on site: down to a surface and back. It fuels from the train\'s tenders of its propellant. A small coupler with no craft on it can take a small tender.'],
  ['Enabler', 'A car that helps the voyage itself but carries nothing and burns nothing: an aeroshell for braking in an atmosphere, and later things like radiation shields.'],
  ['Module', 'A car for the voyage\'s task rather than the voyage itself: an instrument pod, later survey imagers and mining rigs.'],
  ['Voyage', 'A movers\' itinerary: a setup, then a chain of legs that closes with a stay. A repeating voyage closes where it starts, and that closing stay resets the train for the next run; a one-way voyage may end in a flyby instead.'],
  ['Leg', 'One edge between two places: the stays at either end plus the burns and the transfer between them.'],
  ['Stay', 'Time at a place: loading, unloading, refuelling, coupling and leaving cars, or just waiting for a launch window.'],
  ['Facility', 'A kind of structure: a mine, a works, a depot, a mass driver, a habitat. A structure is a facility built somewhere, and any structure makes its node a station. Listed in the Encyclopedia.'],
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
    {m.subtitle && <p className="mover-subtitle">{m.subtitle}</p>}
    <p className="muted">{tonnes(m.dry_t)} dry · {m.max_cars === 0 ? 'pulls no cars' : couplerCounts(couplersOf(m))}</p>
    {m.modes.length > 0 && <table className="drives">
      <thead><tr><th>Drive</th><th>Propellant</th><th className="num">Isp</th><th className="num">Thrust</th><th className="num">Accuracy</th><th>Tank</th><th>Tags</th></tr></thead>
      <tbody>{m.modes.map(md => {
        const tank = !md.propellant ? '—' : md.tank_t ? tonnes(md.tank_t)
          : m.modes.some(o => o.tank_t && (o.tank_propellants ?? [o.propellant]).includes(md.propellant)) ? 'shared' : 'external';
        return <tr key={md.id} className={md.primary ? 'main' : undefined} title={md.primary ? 'The main drive: the one the default plan uses' : undefined}>
          <td>{md.primary && <span className="main-mark" aria-label="main drive">▸ </span>}{md.kind.replace(/_/g, ' ')}{md.core ? ` (${md.core} core)` : ''}</td>
          <td>{md.propellant ? abbr(md.propellant) : '—'}</td>
          <td className="num">{md.isp_s ? `${md.isp_s.toLocaleString('en-US')} s` : '—'}</td>
          <td className="num">{md.thrust_kn ? thrust(md.thrust_kn) : '—'}</td>
          <td className="num">{md.accuracy ?? 1}</td>
          <td title={tank === 'shared' ? 'draws on the tank of another mode that burns the same propellant' : tank === 'external' ? 'no tank aboard: burns from tenders' : undefined}>{tank}</td>
          <td>{(md.tags ?? []).map((t, i) => <span key={t} className={'tag' + ((DRIVE_FUNCTIONS as readonly string[]).includes(t) ? ' fn' : '')} title={DRIVE_TAGS[t] ?? t}>{i ? ', ' : ''}{t}</span>)}</td>
        </tr>;
      })}</tbody>
    </table>}
    {m.hold && <p>Hold: {[m.hold.capacity_persons ? `${m.hold.capacity_persons} seats` : '', m.hold.capacity_t ? tonnes(m.hold.capacity_t) : ''].filter(Boolean).join(', ')}{m.hold.holds?.length ? ` (${m.hold.holds.map(h => catalog.cargo_types.find(c => c.id === h)?.name ?? h).join(', ')})` : ''}</p>}
    {m.aeroshell && <p>Entry shell built in: it can aerocapture and enter an atmosphere without an aeroshell car.</p>}
    {m.build && <p>Built at {(() => { const f = catalog.facility_types.find(x => x.id === m.build!.at)?.name ?? m.build!.at.replace(/_/g, ' '); return `${/^[aeiou]/i.test(f) ? 'an' : 'a'} ${f}`; })()} from {Object.entries(m.build.from).map(([k, q]) => { const ct = catalog.cargo_types.find(c => c.id === k); return ct?.piece_t ? `${q / ct.piece_t === 1 ? 'a' : q / ct.piece_t} ${ct.name ?? k}` : `${tonnes(q)} ${abbr(k)}`; }).join(', ')}</p>}
    {m.note && <p className="note-text">{m.note}</p>}
  </div>;
}

/** Facility kinds, in the order the encyclopedia lists them: what each kind of facility is for. */
const FACILITY_KINDS: Record<string, string> = {
  producer: 'mines, works and plants: they make cargo from other cargo, or from the ground',
  power: 'power and heat',
  assist: 'mass drivers, catchers and tugs: they throw, catch or push trains',
  lift: 'rockets and lifters that raise cargo from a surface to orbit',
  shipyard: 'where movers are built',
  depot: 'cryogenic storage',
  refit: 'repair and refit shops',
  habitat: 'room for crew',
  shunter: 'moving cargo between the cars of a station',
  beam: 'lasers that push sails',
  instrument: 'science',
};

function FacilityEntry({ f, catalog, world, snapshot }: { f: FacilityType; catalog: Catalog; world?: World; snapshot?: Snapshot }) {
  const cargo = (id: string) => { const ct = catalog.cargo_types.find(c => c.id === id); return ct?.name ?? ct?.abbr ?? id.replace(/_/g, ' '); };
  const list = (m?: Record<string, number>) => Object.entries(m ?? {}).map(([k, q]) => `${tonnes(q)} ${cargo(k)}`).join(', ');
  const bits = [
    f.crew ? `crew ${f.crew}` : '',
    list(f.inputs) ? `a day: ${list(f.inputs)} → ${list(f.outputs) || 'nothing'}` : list(f.outputs) ? `makes ${list(f.outputs)} a day` : '',
    ...Object.entries(f.outputs_by_tag ?? {}).map(([tag, out]) => `on a ${tag} body: ${list(out)}`),
    f.operates === 'parked' ? 'works while parked' : '',
    f.modes?.length ? `${f.modes.map(m => `${m.id} mode ${m.dv_kms} km/s${m.g ? ` at ${m.g} g` : ''}`).join(', ')}` : f.dv_kms ? `${f.dv_kms} km/s` : '',
    f.max_t ? `up to ${tonnes(f.max_t)}` : '',
    f.uses_per_day ? `${f.uses_per_day} a day` : '',
    f.payload_t ? `${tonnes(f.payload_t)} a launch, ${f.launches_per_day ?? 1} a day` : '',
    f.cryo_capacity_t ? `stores ${tonnes(f.cryo_capacity_t)} of cryogenic cargo` : '',
    f.crew_capacity ? `room for ${f.crew_capacity}` : '',
    f.per_refit ? `a refit takes ${list(f.per_refit)}${f.duration_d ? ` and ${f.duration_d} days` : ''}` : '',
    f.power_gw ? `${f.power_gw} GW` : '',
  ].filter(Boolean);
  // Where the loaded world has one: node names, with a count where there are several.
  const at = new Map<string, number>();
  for (const st of world?.structures ?? []) if (st.type === f.id) {
    const n = world!.nodes.find(x => x.id === st.node);
    const label = `${n?.name ?? st.node}${st.hypothetical ? ' (hypothetical)' : ''}`;
    at.set(label, (at.get(label) ?? 0) + 1);
  }
  // And on the movers in space: as equipment of a station's class, or of a car coupled to it.
  for (const m of snapshot?.movers ?? []) {
    const cls = catalog.mover_classes.find(c => c.id === m.class);
    const on = (snapshot?.cars ?? []).filter(c => c.at?.mover === m.id).filter(c => catalog.car_types.find(t => t.id === c.type)?.equipment?.includes(f.id)).length + (cls?.equipment?.includes(f.id) ? 1 : 0);
    if (!on || !['station', 'installation'].includes(cls?.category ?? '')) continue;
    const n = world?.nodes.find(x => x.id === m.at?.node);
    const label = `${n?.name ?? String(m.at?.node)} (on ${m.id})`;
    at.set(label, (at.get(label) ?? 0) + on);
  }
  // Equipment rides on cars rather than standing as a structure (a mining rig on a prospecting-rig car).
  const carriedOn = [...catalog.mover_classes, ...catalog.car_types].filter(c => c.equipment?.includes(f.id)).map(c => c.name ?? c.id);
  const where = [at.size ? `In the world: ${[...at].map(([l, n]) => (n > 1 ? `${l} (${n})` : l)).join(', ')}` : '', carriedOn.length ? `Carried as equipment on: ${carriedOn.join(', ')}` : ''].filter(Boolean).join('. ');
  const name = f.name ?? f.id.replace(/_/g, ' ');
  return <div className="entry">
    <h4>{name.charAt(0).toUpperCase() + name.slice(1)}<span className="mover-cat"> {f.site === 'any' ? 'any site' : f.site}</span></h4>
    {bits.length > 0 && <p className="muted">{bits.join(' · ')}</p>}
    {world && <p>{where || 'None in the world yet.'}</p>}
    {f.note && <p className="note-text">{f.note}</p>}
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
    c.max_entry_kms ? `entries up to ${c.max_entry_kms} km/s` : '',
    c.max_protected_t ? `shields up to ${tonnes(c.max_protected_t)}` : '',
  ].filter(Boolean);
  return <tr><td>{c.name ?? c.id}</td><td className="muted">{c.kind}</td><td className="muted">{sizeLabel(c.coupler ?? 'standard')}</td><td>{bits.join(' · ')}</td></tr>;
}

export function HelpMenu({ catalog, world, snapshot }: { catalog: Catalog; world?: World; snapshot?: Snapshot }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'glossary' | 'encyclopedia'>('glossary');
  const [section, setSection] = useState<'stock' | 'facilities'>('stock');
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
          {tab === 'encyclopedia' && <div className="tabs subtabs">
            <button className={section === 'stock' ? 'sel' : ''} onClick={() => setSection('stock')}>Propelled stock</button>
            <button className={section === 'facilities' ? 'sel' : ''} onClick={() => setSection('facilities')}>Facilities</button>
          </div>}
          {tab === 'encyclopedia' && section === 'stock' && <>
            <p className="muted">Every mover and car in the loaded catalog. Loading a mod changes this list.</p>
            <h4 className="section">Movers</h4>
            {[...Object.keys(MOVER_CATEGORIES), ''].map(cat => {
              const ms = sortMovers(catalog, catalog.mover_classes.filter(m => (m.category && m.category in MOVER_CATEGORIES ? m.category : '') === cat));
              return ms.length > 0 && <div key={cat || 'other'} className="mover-category">
                <h5>{cat ? cat.charAt(0).toUpperCase() + cat.slice(1) : 'Other'}{cat && <span className="muted"> · {MOVER_CATEGORIES[cat]}</span>}</h5>
                {ms.map(m => <MoverEntry key={m.id} m={m} catalog={catalog} />)}
              </div>;
            })}
            <h4 className="section">Cars</h4>
            <table className="cars"><thead><tr><th>Car</th><th>Kind</th><th>Coupler</th><th /></tr></thead><tbody>{catalog.car_types.map(c => <CarEntry key={c.id} c={c} catalog={catalog} />)}</tbody></table>
          </>}
          {tab === 'encyclopedia' && section === 'facilities' && <>
            <p className="muted">Every kind of structure and equipment in the loaded catalog: what it does, and where the world has one. In space, they ride on stations, as cars or as the station's own equipment.</p>
            {[...Object.keys(FACILITY_KINDS), ''].map(kind => {
              const fs = catalog.facility_types.filter(f => (f.kind in FACILITY_KINDS ? f.kind : '') === kind);
              return fs.length > 0 && <div key={kind || 'other'} className="mover-category">
                <h5>{kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : 'Other'}{kind && <span className="muted"> · {FACILITY_KINDS[kind]}</span>}</h5>
                {fs.map(f => <FacilityEntry key={f.id} f={f} catalog={catalog} world={world} snapshot={snapshot} />)}
              </div>;
            })}
          </>}
        </div>
      </div>
    </div>}
  </>;
}
