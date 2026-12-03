import { carsOn } from '../data/stations';
import type { ReactNode } from 'react';
import { bodyName, groupOf, groups, KIND_WORDS, nodeContents, nodeName, nodesOf, onSurface, tally, type Group, type Tally } from '../atlas';
import type { Body, Game, WorldNode } from '../data/schema';
import { NOTIONAL_REASON } from '../data/schema';
import { fmtMass } from '../format';
import { useGame } from './game';
import { stockText } from './NodeLink';
import { atlasHref, href } from './route';

// The Atlas: lists all the way down. Groups → bodies → nodes (surface, in space) → what is there.

const pretty = (id: string) => id.replace(/_/g, ' ');
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function Crumbs({ trail }: { trail: [string, string?][] }) {
  return <p className="crumbs">{trail.map(([label, to], i) => <span key={i}>{i > 0 && ' › '}{to ? <a href={to}>{label}</a> : <strong>{label}</strong>}</span>)}</p>;
}

function Tags({ tags }: { tags?: string[] }) {
  return tags?.length ? <>{tags.map(t => <span key={t} className="chip">{t}</span>)}</> : null;
}

const tallyBits = (t: Tally, places = false) => [places && t.places && plural(t.places, 'place'), t.structures && plural(t.structures, 'structure'), t.crew && `${t.crew} crew`, t.cars && plural(t.cars, 'idle car'), t.movers && plural(t.movers, 'mover')].filter(Boolean) as string[];

/** One line on what a set of nodes holds: "6 structures · 20 crew · 4 idle cars", then anything
 *  hypothetical counted apart, in amber, so it is never taken for the real thing. */
function TallyLine({ g, nodes }: { g: Game; nodes: WorldNode[] }) {
  const t = tally(g, nodes.map(n => n.id));
  const real = tallyBits(t.real);
  const hyp = tallyBits(t.hypothetical, true);
  return <>
    <span className="muted">{real.length ? real.join(' · ') : hyp.length ? 'nothing real here yet' : 'nothing here yet'}</span>
    {hyp.length > 0 && <span className="hypo"> · hypothetical: {hyp.join(' · ')}</span>}
  </>;
}

/** A label for anything hypothetical. */
const Hypo = ({ on }: { on?: boolean }) => (on ? <span className="chip hypo-chip">hypothetical</span> : null);

function GroupsPage({ g }: { g: Game }) {
  return <>
    <Crumbs trail={[['Atlas']]} />
    <ul className="atlas-list">{groups(g.world).map(gr => {
      const nodes = gr.bodies.flatMap(b => nodesOf(g.world, b.id));
      return <li key={gr.id}>
        <a href={atlasHref('group', gr.id)} className="atlas-name">{gr.name}</a>
        <span className="muted"> · {gr.bodies.map(b => bodyName(g.world, b.id)).join(', ')}</span>
        <div><TallyLine g={g} nodes={nodes} /></div>
      </li>;
    })}</ul>
  </>;
}

function GroupPage({ g, gr }: { g: Game; gr: Group }) {
  const row = (b: Body, sub: boolean) => <li key={b.id} className={[sub ? 'sub' : '', b.hypothetical ? 'hypo' : ''].filter(Boolean).join(' ')}>
    <a href={atlasHref('body', b.id)} className="atlas-name">{bodyName(g.world, b.id)}</a>
    <span className="muted"> · {pretty(b.kind ?? 'body')}</span> <Hypo on={b.hypothetical} /> <Tags tags={b.tags} />
    <div><TallyLine g={g} nodes={nodesOf(g.world, b.id)} /></div>
  </li>;
  return <>
    <Crumbs trail={[['Atlas', href('atlas')], [gr.name]]} />
    {gr.note && <p className="muted">{gr.note}</p>}
    <ul className="atlas-list">{gr.bodies.map(b => row(b, !!gr.primary && b.id !== gr.primary.id))}</ul>
  </>;
}

function NodeRows({ g, nodes }: { g: Game; nodes: WorldNode[] }) {
  if (!nodes.length) return <p className="muted">None.</p>;
  return <ul className="atlas-list">{nodes.map(n => {
    const c = nodeContents(g, n.id)!;
    const real = c.stock.filter(l => !l.hypothetical && !n.hypothetical);
    const hyp = c.stock.filter(l => l.hypothetical || n.hypothetical);
    const store = real.slice(0, 4).map(l => stockText(g, l.cargo, l.qty));
    return <li key={n.id} className={n.hypothetical ? 'hypo' : ''}>
      <a href={atlasHref('node', n.id)} className="atlas-name">{nodeName(g.world, n.id)}</a>
      <span className="muted"> · {KIND_WORDS[n.kind] ?? pretty(n.kind)}</span> <Hypo on={n.hypothetical} />
      {n.notional && <span className="muted" title={NOTIONAL_REASON}> · <em>notional</em></span>}
      <div><TallyLine g={g} nodes={[n]} />{store.length > 0 && <span className="muted"> · {store.join(', ')}{real.length > 4 ? ', …' : ''}</span>}
        {hyp.length > 0 && <span className="hypo"> · hypothetical stock: {hyp.map(l => stockText(g, l.cargo, l.qty)).join(', ')}</span>}
        {c.unlimited && <span className="hypo"> · hypothetical stock: unlimited</span>}</div>
    </li>;
  })}</ul>;
}

function BodyPage({ g, b }: { g: Game; b: Body }) {
  const gr = groupOf(g.world, b.id);
  const nodes = nodesOf(g.world, b.id);
  const moons = g.world.bodies.filter(x => x.parent === b.id);
  return <>
    <Crumbs trail={[['Atlas', href('atlas')], ...(gr ? [[gr.name, atlasHref('group', gr.id)] as [string, string]] : []), [bodyName(g.world, b.id)]]} />
    <p className="muted">{pretty(b.kind ?? 'body')}{b.atmosphere ? ' · atmosphere' : ''} <Tags tags={b.tags} /></p>
    {b.note && <p>{b.note}</p>}
    <h3>On the surface</h3>
    <NodeRows g={g} nodes={nodes.filter(onSurface)} />
    <h3>In space</h3>
    <NodeRows g={g} nodes={nodes.filter(n => !onSurface(n))} />
    {moons.length > 0 && <><h3>Moons</h3><ul className="atlas-list">{moons.map(m => <li key={m.id}><a href={atlasHref('body', m.id)} className="atlas-name">{bodyName(g.world, m.id)}</a> <Tags tags={m.tags} /></li>)}</ul></>}
  </>;
}

/** A row that opens to show what is inside: lists all the way down. */
function Item({ head, children, hypo }: { head: ReactNode; children?: ReactNode; hypo?: boolean }) {
  const cls = hypo ? 'hypo' : undefined;
  if (!children) return <li className={cls}>{head}</li>;
  return <li className={cls}><details><summary>{head}</summary><div className="item-body">{children}</div></details></li>;
}

function Amounts({ g, of }: { g: Game; of: Record<string, number> }) {
  const lines = Object.entries(of).filter(([, q]) => q > 1e-9);
  return lines.length ? <ul>{lines.map(([k, q]) => <li key={k}>{stockText(g, k, q)}</li>)}</ul> : <p className="muted">Empty.</p>;
}

function NodePage({ g, n }: { g: Game; n: WorldNode }) {
  const c = nodeContents(g, n.id)!;
  const gr = groupOf(g.world, n.body);
  const carName = (type: string) => g.catalog.car_types.find(t => t.id === type)?.name ?? pretty(type);
  // Snapshot tanks are keyed by drive mode; show them by propellant.
  const tanksByPropellant = (cls: string, tanks: Record<string, number>) => {
    const modes = g.catalog.mover_classes.find(m => m.id === cls)?.modes ?? [];
    const out: Record<string, number> = {};
    for (const [k, q] of Object.entries(tanks)) { const p = modes.find(md => md.id === k)?.propellant ?? k; out[p] = (out[p] ?? 0) + q; }
    return out;
  };
  const moverName = (cls: string) => g.catalog.mover_classes.find(m => m.id === cls)?.name ?? pretty(cls);
  return <>
    <Crumbs trail={[['Atlas', href('atlas')], ...(gr ? [[gr.name, atlasHref('group', gr.id)] as [string, string]] : []), [bodyName(g.world, n.body), atlasHref('body', n.body)], [nodeName(g.world, n.id)]]} />
    <p className="muted">{KIND_WORDS[n.kind] ?? pretty(n.kind)} · <a href={atlasHref('body', n.body)}>{bodyName(g.world, n.body)}</a> <Hypo on={n.hypothetical} /></p>
    {n.hypothetical && <p className="hypo">This place is hypothetical: it, and everything listed here, exists only for planning.</p>}
    {n.note && <p>{n.note}</p>}
    {n.notional && <p className="muted"><em>{NOTIONAL_REASON}</em> It can't be a stop.</p>}

    <h3>Structures</h3>
    {c.structures.length ? <ul className="atlas-list">{c.structures.map(s => {
      const ft = g.catalog.facility_types.find(f => f.id === s.type);
      const facts = ft ? [
        ft.crew && `crew ${ft.crew}`,
        ft.outputs && Object.keys(ft.outputs).length && `makes ${Object.entries(ft.outputs).map(([k, q]) => `${q} ${pretty(k)}/d`).join(', ')}`,
        ft.inputs && Object.keys(ft.inputs).length && `uses ${Object.entries(ft.inputs).map(([k, q]) => `${q} ${pretty(k)}/d`).join(', ')}`,
        ft.dv_kms && `Δv ${ft.dv_kms} km/s for up to ${fmtMass(ft.max_t ?? 0)}`,
        ft.payload_t && `${fmtMass(ft.payload_t)} per launch, ${ft.launches_per_day}/d`,
      ].filter(Boolean) as string[] : [];
      return <Item key={s.id} hypo={s.hypothetical} head={<>{pretty(s.type)} <span className="muted">· {ft?.kind ?? 'structure'}{s.active || s.hypothetical ? '' : ' · inactive'}</span> <Hypo on={s.hypothetical} /></>}>
        {facts.length > 0 || s.note || s.to || s.serves ? <>
          {facts.length > 0 && <p>{facts.join(' · ')}</p>}
          {s.to && <p>Lifts to <a href={atlasHref('node', s.to)}>{nodeName(g.world, s.to)}</a></p>}
          {s.serves && <p className="muted">Serves {s.serves}</p>}
          {s.note && <p className="muted">{s.note}</p>}
        </> : undefined}
      </Item>;
    })}</ul> : <p className="muted">None: {c.stock.length ? '' : 'with no structure, nothing can be stored here.'}</p>}

    {c.colonies.length > 0 && <><h3>Colonies</h3><ul className="atlas-list">{c.colonies.map(col =>
      <li key={col.id} className={col.hypothetical ? 'hypo' : ''}>{pretty(col.id)} <Hypo on={col.hypothetical} /> <span className="muted">· {col.crew_needed} crew · upkeep {Object.entries(col.upkeep_per_d).map(([k, q]) => `${q} t ${pretty(k)}/d`).join(', ')}</span></li>)}</ul></>}

    <h3>In store</h3>
    {c.stock.some(l => !l.hypothetical) ? <ul className="atlas-list">{c.stock.filter(l => !l.hypothetical).map(l => <li key={l.cargo} className={n.hypothetical ? 'hypo' : ''}>{stockText(g, l.cargo, l.qty)}</li>)}</ul> : <p className="muted">Nothing real.</p>}
    {c.unlimited && <>
      <h3 className="hypo">Hypothetical stock</h3>
      <p className="hypo">Unlimited: a hypothetical station here is a source and sink for anything it can store. A plan's check reports what it would take from it and give to it.</p>
    </>}
    {c.stock.some(l => l.hypothetical) && <>
      <h3 className="hypo">Hypothetical stock</h3>
      <ul className="atlas-list">{c.stock.filter(l => l.hypothetical).map(l => <li key={l.cargo} className="hypo">{stockText(g, l.cargo, l.qty)} <Hypo on /></li>)}</ul>
    </>}

    <h3>Idle cars</h3>
    {c.cars.length ? <ul className="atlas-list">{c.cars.map(car =>
      <Item key={car.id} head={<>{carName(car.type)} <span className="muted">· {car.id}{car.owner && car.owner !== 'player' ? ` · owned by ${car.owner}` : ''}</span></>}><Amounts g={g} of={car.contents} /></Item>)}</ul> : <p className="muted">None.</p>}

    <h3>Movers</h3>
    {c.movers.length ? <ul className="atlas-list">{c.movers.map(m =>
      <Item key={m.id} head={<>{moverName(m.class)} <span className="muted">· {g.catalog.mover_classes.find(x => x.id === m.class)?.category ?? 'mover'} · {m.id}{typeof m.at.pool === 'string' ? ` · pool ${pretty(m.at.pool)}` : ''}{m.owner && m.owner !== 'player' ? ` · owned by ${m.owner}` : ''}</span></>}>
        <p className="muted">Tanks</p><Amounts g={g} of={tanksByPropellant(m.class, m.tanks)} />
        {m.hold && <><p className="muted">Hold</p><Amounts g={g} of={m.hold} /></>}
        {(() => { const on = carsOn(g, m.id); return on.length > 0 && <><p className="muted">Coupled</p><p>{on.map(car => { const craft = g.catalog.mover_classes.some(c => c.id === car.type); return craft ? `${moverName(car.type)} ${car.id} (docked)` : `${carName(car.type)} (${car.id})`; }).join(', ')}</p></>; })()}
      </Item>)}</ul> : <p className="muted">None.</p>}

    <h3>Routes from here</h3>
    {c.routes.length ? <ul className="atlas-list">{c.routes.map(r =>
      <li key={r.edge} className={r.hypothetical ? 'hypo' : ''}><a href={atlasHref('node', r.to)}>{nodeName(g.world, r.to)}</a> <span className="muted">· {r.kind}</span> <Hypo on={r.hypothetical} /></li>)}</ul> : <p className="muted">None.</p>}
  </>;
}

export function Atlas({ route }: { route: string[] }) {
  const g = useGame();
  const [kind, id] = route;
  let page: ReactNode = <GroupsPage g={g} />;
  if (kind === 'group') {
    const gr = groups(g.world).find(x => x.id === id);
    page = gr ? <GroupPage g={g} gr={gr} /> : <p className="bad">No group {id}.</p>;
  } else if (kind === 'body') {
    const b = g.world.bodies.find(x => x.id === id);
    page = b ? <BodyPage g={g} b={b} /> : <p className="bad">No body {id}.</p>;
  } else if (kind === 'node') {
    const n = g.world.nodes.find(x => x.id === id);
    page = n ? <NodePage g={g} n={n} /> : <p className="bad">No place {id}.</p>;
  }
  return <section className="atlas">{page}</section>;
}
