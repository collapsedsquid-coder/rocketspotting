import { useState } from 'react';
import type { Catalog } from '../data/schema';
import { couplersOf, sortMovers } from '../data/schema';
import { couplerCounts, sizeLabel } from '../data/couplers';
import { fmtMass } from '../format';
import { carsThatFit, consistStats, craftOf, isMainFuel, MOVER_GROUPS, moverGroup, ownFill, ownSpaces, type Consist, type ConsistFill } from '../planner/course';
import { holdsCargo } from '../planner/walk';

// Assemble a consist for the leg planner: a mover, cars that fit its couplers, and cargo in them.
// The sums update as you go, so you can see when it's overloaded or short of Δv.

export function ConsistPicker({ catalog, value, onChange, onClose, deploy }: {
  catalog: Catalog; value?: Consist; onChange: (c: Consist | undefined) => void; onClose: () => void;
  /** A button beside Close that does something with the consist (Deploy), then closes the picker. */
  deploy?: { label: string; title?: string; primary?: boolean; onClick: () => void };
}) {
  const c = value;
  const movers = sortMovers(catalog, catalog.mover_classes);
  const groups = [...MOVER_GROUPS.map(gr => ({ key: gr.key, label: gr.label })), { key: 'other', label: 'Other' }]
    .map(gr => ({ ...gr, list: movers.filter(m => moverGroup(m) === gr.key) })).filter(gr => gr.list.length);
  const pickMover = (id: string) => onChange(id ? { mover: id, cars: [] } : undefined);
  // The type list: the current mover's, or the one picked, or the first.
  const current = catalog.mover_classes.find(m => m.id === c?.mover);
  const [kindPicked, setKind] = useState<string | undefined>();
  const kind = current ? moverGroup(current) : kindPicked ?? groups[0]?.key;
  const st = consistStats(catalog, c);
  const carName = (id: string) => catalog.car_types.find(t => t.id === id)?.name ?? catalog.mover_classes.find(m => m.id === id)?.name ?? id;
  const fits = c ? carsThatFit(catalog, c) : [];
  const own = st.mover ? ownSpaces(catalog, st.mover) : [];
  // Tenders for the main drive's fuel first (green), then tenders for the mover's other drives (amber), then the rest.
  const mainP = st.mode?.propellant;
  const otherP = new Set((st.mover?.modes ?? []).flatMap(m => [m.propellant, ...(m.tank_propellants ?? [])]).filter((x): x is string => !!x && x !== mainP));
  const tenderFor = (id: string) => { const t = catalog.car_types.find(x => x.id === id); return t?.kind === 'tender' ? t : undefined; };
  const holdsAny = (id: string, ps: Iterable<string>) => { const t = tenderFor(id); return !!t && [...ps].some(p => holdsCargo(t, p, catalog)); };
  const pName = (id?: string) => catalog.cargo_types.find(k => k.id === id)?.abbr ?? id;
  const fitGroups = [
    { key: 'fuel-main', label: `Tenders for the main drive${mainP ? ` (${pName(mainP)})` : ''}`, ids: fits.filter(id => mainP && holdsAny(id, [mainP])) },
    { key: 'fuel-other', label: `Tenders for its other drives (${[...otherP].map(pName).join(', ') || 'none'})`, ids: fits.filter(id => !(mainP && holdsAny(id, [mainP])) && holdsAny(id, otherP)) },
    { key: 'craft', label: 'Small craft (docked)', ids: fits.filter(id => !!craftOf(catalog, id)) },
    { key: 'other-cars', label: 'Other cars', ids: fits.filter(id => !craftOf(catalog, id) && !(mainP && holdsAny(id, [mainP])) && !holdsAny(id, otherP)) },
  ];
  const set = (cars: Consist['cars']) => c && onChange({ ...c, cars });
  // A car that takes only one cargo has no choice to make: it starts empty with that cargo set.
  const onlyCargo = (type: string): { cargo?: string } => {
    const t = catalog.car_types.find(x => x.id === type);
    const ks = t ? catalog.cargo_types.filter(k => holdsCargo(t, k.id, catalog)) : [];
    return ks.length === 1 ? { cargo: ks[0].id } : {};
  };
  const isCrew = (id?: string) => catalog.cargo_types.find(x => x.id === id)?.class === 'crew';
  const capOf = (type: string, cargo?: string) => { const t = catalog.car_types.find(x => x.id === type); return isCrew(cargo) ? t?.capacity_persons ?? 0 : t?.capacity_t ?? 0; };
  return <div className="consist-picker">
    <div className="row">
      <label>Type <select value={kind} onChange={e => { setKind(e.target.value); const first = groups.find(gr => gr.key === e.target.value)?.list[0]; pickMover(first?.id ?? ''); }}>
        {groups.map(gr => <option key={gr.key} value={gr.key}>{gr.label}</option>)}
      </select></label>
      <label>Mover <select value={c?.mover ?? ''} onChange={e => pickMover(e.target.value)}>
        <option value="">— pick one —</option>
        {(groups.find(gr => gr.key === kind)?.list ?? []).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select></label>
      {c && <label title="How many of the mover, coupled together and burning together: each brings its own couplers, tanks and hold">× <input type="number" className="count" min={1} max={8} value={c.count ?? 1}
        onChange={e => { const n = Math.max(1, Math.min(8, Math.floor(Number(e.target.value) || 1))); onChange({ ...c, count: n > 1 ? n : undefined }); }} /></label>}
      {c && <button className="link" onClick={() => pickMover('')}>clear</button>}
    </div>
    <div className="row">
      {st.mover ? <span><strong>{st.mover.name}{st.count > 1 ? ` × ${st.count}` : ''}</strong> <span className="muted">· {st.count > 1 ? 'each ' : ''}{st.mover.max_cars ? couplerCounts(couplersOf(st.mover)) : 'no couplers'}{st.mode ? ` · ${st.mode.kind}` : ' · no drive'}{st.mode?.isp_s ? `, ${st.mode.isp_s} s` : ''}{st.mode?.propellant ? `, ${fmtMass(st.mode.tank_t ?? 0)} of ${st.mode.propellant}` : ''}</span></span> : <span className="muted">Pick a mover from one of the lists.</span>}
      <span className="close">
        {c && deploy && <><button className={deploy.primary ? 'primary' : ''} title={deploy.title} onClick={() => { deploy.onClick(); onClose(); }}>{deploy.label}</button>{' '}</>}
        <button onClick={onClose} title="Close the picker, changing nothing else">Close</button>
      </span>
    </div>
    {c && <>
      <table className="consist-cars">
        <thead><tr><th>Space</th><th>Cargo</th><th>Load</th><th /></tr></thead>
        <tbody>
          <tr className="section"><td colSpan={4}>{st.count > 1 ? `Each ${st.mover!.name} (${st.count} alike)` : `The ${st.mover!.name} itself`}</td></tr>
          {own.length === 0 && <tr><td colSpan={4} className="muted">No tanks or hold of its own.</td></tr>}
          {own.map(sp => {
            const f = ownFill(c, sp);
            const fuel = sp.tank && f.cargo === st.mode?.propellant;
            const crew = isCrew(f.cargo);
            const cap = crew ? sp.capPersons ?? 0 : sp.capT;
            const upd = (patch: Partial<ConsistFill>) => {
              const next = { ...f, ...patch };
              onChange(sp.tank ? { ...c, tanks: { ...c.tanks, [sp.tank]: next } } : { ...c, hold: next });
            };
            const name = (id: string) => catalog.cargo_types.find(k => k.id === id)?.abbr ?? id;
            return <tr key={sp.key} className={fuel ? 'fuel' : ''}>
              <td>{sp.label}{sp.main ? <span className="muted"> · main drive</span> : null}</td>
              <td>{sp.choices.length > 1 || sp.hold ? <select value={f.cargo ?? ''} onChange={e => upd({ cargo: e.target.value || undefined, qty: e.target.value ? Math.min(f.qty || cap, cap) : 0 })}>
                {sp.hold && <option value="">empty</option>}
                {sp.choices.map(k => <option key={k} value={k}>{name(k)}</option>)}
              </select> : <span className="locked">{f.cargo ? name(f.cargo) : '—'}</span>}</td>
              <td>{f.cargo ? <><input type="number" min={0} max={cap} step="any" value={f.qty} className={f.qty > cap ? 'over' : ''} onChange={e => upd({ qty: Math.max(0, Number(e.target.value) || 0) })} /> <span className="muted">/ {cap} {crew ? 'people' : 't'}</span> <button className="link" onClick={() => upd({ qty: cap })}>fill</button></> : null}</td>
              <td>{fuel ? <span className="fuel-note">fuel for the main drive</span> : null}</td>
            </tr>;
          })}
          <tr className="section"><td colSpan={4}>Cars</td></tr>
          {c.cars.map((car, i) => {
            const t = catalog.car_types.find(x => x.id === car.type);
            const upd = (patch: Partial<typeof car>) => set(c.cars.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            const remove = <button className="link" onClick={() => set(c.cars.filter((_, j) => j !== i))} title="Take this car off">remove</button>;
            // A docked small craft: its fuel is the load, its propellant fixed.
            const craft = craftOf(catalog, car.type);
            if (craft) return <tr key={i}>
              <td>{craft.name} <span className="muted">· docked · {sizeLabel(catalog.mover_classes.find(m => m.id === car.type)?.coupler ?? 'standard')}</span></td>
              <td><span className="locked">{craft.propellant ? catalog.cargo_types.find(k => k.id === craft.propellant)?.abbr ?? craft.propellant : '—'}</span></td>
              <td><input type="number" min={0} max={craft.tankT} step="any" value={car.qty} className={car.qty > craft.tankT ? 'over' : ''} onChange={e => upd({ qty: Math.max(0, Number(e.target.value) || 0) })} /> <span className="muted">/ {craft.tankT} t in its tank</span> <button className="link" onClick={() => upd({ qty: craft.tankT })}>fill</button></td>
              <td>{remove}</td>
            </tr>;
            const cargoes = t ? catalog.cargo_types.filter(k => holdsCargo(t, k.id, catalog)) : [];
            // An older consist may have a single-cargo car left empty with no cargo set: treat it as set.
            const cargo = car.cargo ?? (cargoes.length === 1 ? cargoes[0].id : undefined);
            const cap = capOf(car.type, cargo);
            const fuel = isMainFuel(catalog, st.mover, car);
            return <tr key={i} className={fuel ? 'fuel' : ''}>
              <td>{carName(car.type)} <span className="muted">· {sizeLabel(t?.coupler ?? 'standard')}</span></td>
              <td>{cargoes.length === 1 ? <span className="locked" title="The only cargo this car takes">{cargoes[0].abbr ?? cargoes[0].id}</span> : cargoes.length ? <select value={car.cargo ?? ''} onChange={e => upd({ cargo: e.target.value || undefined, qty: e.target.value ? Math.min(car.qty || capOf(car.type, e.target.value), capOf(car.type, e.target.value)) : 0 })}>
                <option value="">empty</option>
                {cargoes.map(k => <option key={k.id} value={k.id}>{k.abbr ?? k.id}</option>)}
              </select> : <span className="muted">—</span>}</td>
              <td>{cargo ? <><input type="number" min={0} max={cap} step="any" value={car.qty} className={car.qty > cap ? 'over' : ''} onChange={e => upd({ cargo, qty: Math.max(0, Number(e.target.value) || 0) })} /> <span className="muted">/ {cap} {isCrew(cargo) ? 'people' : 't'}</span> <button className="link" onClick={() => upd({ cargo, qty: cap })}>fill</button></> : null}</td>
              <td>{fuel ? <span className="fuel-note">fuel for the main drive · </span> : null}{remove}</td>
            </tr>;
          })}
          <tr><td colSpan={4}>{fits.length ? <select value="" onChange={e => e.target.value && set([...c.cars, { type: e.target.value, ...onlyCargo(e.target.value), qty: craftOf(catalog, e.target.value)?.tankT ?? 0 }])}>
            <option value="">+ add a car…</option>
            {fitGroups.map(gr => gr.ids.length > 0 && <optgroup key={gr.key} label={gr.label} className={gr.key}>
              {gr.ids.map(id => <option key={id} value={id} className={gr.key}>{carName(id)}</option>)}
            </optgroup>)}
          </select> : <span className="muted">{c.cars.length ? 'No free coupler takes another car.' : 'No car fits this mover.'}</span>}</td></tr>
        </tbody>
      </table>
      <p className="consist-sums">
        <span>Dry {fmtMass(st.dryT)}</span> · <span>cargo {fmtMass(st.cargoT)}</span> · <span className="fuel-text">main-drive fuel {fmtMass(st.propT)}</span> · <strong>{fmtMass(st.fullT)} full</strong>
        {' · '}<strong className="key-stat">Δv {st.dvKms.toFixed(2)} km/s</strong> in hand{st.accelG > 0 && <span className="muted"> · {st.accelG >= 0.01 ? `${st.accelG.toFixed(2)} g` : `${(st.accelG * 1000).toFixed(2)} mg`} on full tanks</span>}
      </p>
      {st.problems.length > 0 && <ul className="issues">{st.problems.map((p, i) => <li key={i} className="error">{p}</li>)}</ul>}
    </>}
  </div>;
}
