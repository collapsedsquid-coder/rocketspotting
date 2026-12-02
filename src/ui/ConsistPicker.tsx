import type { Catalog } from '../data/schema';
import { fmtMass } from '../format';
import { carsThatFit, consistStats, cradleCraft, MOVER_GROUPS, moverGroup, type Consist } from '../planner/course';
import { holdsCargo } from '../planner/walk';

// Assemble a consist for the leg planner: a mover, cars that fit its couplers, and cargo in them.
// The sums update as you go, so you can see when it's overloaded or short of Δv.

export function ConsistPicker({ catalog, value, onChange, onClose }: {
  catalog: Catalog; value?: Consist; onChange: (c: Consist | undefined) => void; onClose: () => void;
}) {
  const movers = [...catalog.mover_classes].sort((a, b) => a.name.localeCompare(b.name));
  const groups = [...MOVER_GROUPS.map(gr => ({ key: gr.key, label: gr.label })), { key: 'other', label: 'Other' }]
    .map(gr => ({ ...gr, list: movers.filter(m => moverGroup(m) === gr.key) })).filter(gr => gr.list.length);
  const pickMover = (id: string) => onChange(id ? { mover: id, cars: [] } : undefined);
  const c = value;
  const st = consistStats(catalog, c);
  const carName = (id: string) => catalog.car_types.find(t => t.id === id)?.name ?? id;
  const fits = c ? carsThatFit(catalog, c) : [];
  const set = (cars: Consist['cars']) => c && onChange({ ...c, cars });
  const isCrew = (id?: string) => catalog.cargo_types.find(x => x.id === id)?.class === 'crew';
  const capOf = (type: string, cargo?: string) => { const t = catalog.car_types.find(x => x.id === type); return isCrew(cargo) ? t?.capacity_persons ?? 0 : t?.capacity_t ?? 0; };
  return <div className="consist-picker">
    <div className="row">
      <span className="mover-groups">{groups.map(gr => {
        const mine = gr.list.some(m => m.id === c?.mover);
        return <select key={gr.key} className={mine ? 'chosen' : ''} value={mine ? c!.mover : ''} onChange={e => e.target.value && pickMover(e.target.value)} aria-label={gr.label}>
          <option value="">{gr.label}</option>
          {gr.list.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>;
      })}</span>
      {c && <button className="link" onClick={() => pickMover('')}>clear</button>}
    </div>
    <div className="row">
      {st.mover ? <span><strong>{st.mover.name}</strong> <span className="muted">· {st.mover.max_cars} coupler{st.mover.max_cars === 1 ? '' : 's'}{st.mode ? ` · ${st.mode.kind}` : ' · no drive'}{st.mode?.isp_s ? `, ${st.mode.isp_s} s` : ''}{st.mode?.propellant ? `, ${fmtMass(st.mode.tank_t ?? 0)} of ${st.mode.propellant}` : ''}</span></span> : <span className="muted">Pick a mover from one of the lists.</span>}
      <button className="close" onClick={onClose}>Done</button>
    </div>
    {c && <>
      <table className="consist-cars">
        <thead><tr><th>Car</th><th>Cargo</th><th>Load</th><th /></tr></thead>
        <tbody>
          {c.cars.map((car, i) => {
            const t = catalog.car_types.find(x => x.id === car.type);
            const crafts = cradleCraft(catalog, car.type);
            const craft = crafts.find(x => x.id === car.cargo);
            const cargoes = crafts.length ? crafts.map(x => ({ id: x.id, abbr: x.name })) : t ? catalog.cargo_types.filter(k => holdsCargo(t, k.id, catalog)) : [];
            const cap = crafts.length ? craft?.tankT ?? 0 : capOf(car.type, car.cargo);
            const capOfPick = (id: string) => crafts.length ? crafts.find(x => x.id === id)?.tankT ?? 0 : capOf(car.type, id);
            const upd = (patch: Partial<typeof car>) => set(c.cars.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return <tr key={i}>
              <td>{carName(car.type)} <span className="muted">· {t?.coupler ?? 'standard'}</span></td>
              <td>{cargoes.length ? <select value={car.cargo ?? ''} onChange={e => upd({ cargo: e.target.value || undefined, qty: e.target.value ? Math.min(car.qty || capOfPick(e.target.value), capOfPick(e.target.value)) : 0 })}>
                <option value="">empty</option>
                {cargoes.map(k => <option key={k.id} value={k.id}>{k.abbr ?? k.id}</option>)}
              </select> : <span className="muted">—</span>}</td>
              <td>{car.cargo ? <><input type="number" min={0} max={cap} step="any" value={car.qty} className={car.qty > cap ? 'over' : ''} onChange={e => upd({ qty: Math.max(0, Number(e.target.value) || 0) })} /> <span className="muted">/ {cap} {craft ? `t ${craft.propellant ?? 'fuel'} in its tank` : isCrew(car.cargo) ? 'people' : 't'}</span> <button className="link" onClick={() => upd({ qty: cap })}>fill</button></> : null}</td>
              <td><button className="link" onClick={() => set(c.cars.filter((_, j) => j !== i))} title="Take this car off">remove</button></td>
            </tr>;
          })}
          <tr><td colSpan={4}>{fits.length ? <select value="" onChange={e => e.target.value && set([...c.cars, { type: e.target.value, qty: 0 }])}>
            <option value="">+ add a car…</option>
            {fits.map(id => <option key={id} value={id}>{carName(id)}</option>)}
          </select> : <span className="muted">{c.cars.length ? 'No free coupler takes another car.' : 'No car fits this mover.'}</span>}</td></tr>
        </tbody>
      </table>
      <p className="consist-sums">
        <span>Dry {fmtMass(st.dryT)}</span> · <span>cargo {fmtMass(st.cargoT)}</span> · <span>propellant {fmtMass(st.propT)}</span> · <strong>{fmtMass(st.fullT)} full</strong>
        {' · '}<strong className="key-stat">Δv {st.dvKms.toFixed(2)} km/s</strong> in hand{st.accelG > 0 && <span className="muted"> · {st.accelG >= 0.01 ? `${st.accelG.toFixed(2)} g` : `${(st.accelG * 1000).toFixed(2)} mg`} on full tanks</span>}
      </p>
      {st.problems.length > 0 && <ul className="issues">{st.problems.map((p, i) => <li key={i} className="error">{p}</li>)}</ul>}
    </>}
  </div>;
}
