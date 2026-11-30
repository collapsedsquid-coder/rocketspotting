import type { ReactNode } from 'react';
import { bodyName, groupOf, groups, KIND_WORDS, nodeContents, nodeName, nodesOf, onSurface, tally, type Group } from '../atlas';
import type { Body, Game, WorldNode } from '../data/schema';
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

/** One line on what a set of nodes holds: "6 structures · 2 colonies · 4 idle cars". */
function TallyLine({ g, nodes }: { g: Game; nodes: WorldNode[] }) {
  const t = tally(g, nodes.map(n => n.id));
  const bits = [t.structures && plural(t.structures, 'structure'), t.crew && `${t.crew} crew`, t.cars && plural(t.cars, 'idle car'), t.movers && plural(t.movers, 'mover')].filter(Boolean);
  return <span className="muted">{bits.length ? bits.join(' · ') : 'nothing here yet'}</span>;
}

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
  const row = (b: Body, sub: boolean) => <li key={b.id} className={sub ? 'sub' : ''}>
    <a href={atlasHref('body', b.id)} className="atlas-name">{bodyName(g.world, b.id)}</a>
    <span className="muted"> · {pretty(b.kind ?? 'body')}</span> <Tags tags={b.tags} />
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
    const store = c.stock.slice(0, 4).map(l => stockText(g, l.cargo, l.qty));
    return <li key={n.id}>
      <a href={atlasHref('node', n.id)} className="atlas-name">{nodeName(g.world, n.id)}</a>
      <span className="muted"> · {KIND_WORDS[n.kind] ?? pretty(n.kind)}{n.hypothetical ? ' · hypothetical' : ''}</span>
      <div><TallyLine g={g} nodes={[n]} />{store.length > 0 && <span className="muted"> · {store.join(', ')}{c.stock.length > 4 ? ', …' : ''}</span>}</div>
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
function Item({ head, children }: { head: ReactNode; children?: ReactNode }) {
  if (!children) return <li>{head}</li>;
  return <li><details><summary>{head}</summary><div className="item-body">{children}</div></details></li>;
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
    <p className="muted">{KIND_WORDS[n.kind] ?? pretty(n.kind)} · <a href={atlasHref('body', n.body)}>{bodyName(g.world, n.body)}</a>{n.hypothetical ? ' · hypothetical' : ''}</p>
    {n.note && <p>{n.note}</p>}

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
      return <Item key={s.id} head={<>{pretty(s.type)} <span className="muted">· {ft?.kind ?? 'structure'}{s.active ? '' : ' · inactive'}{s.hypothetical ? ' · hypothetical' : ''}</span></>}>
        {facts.length > 0 || s.note || s.to || s.serves ? <>
          {facts.length > 0 && <p>{facts.join(' · ')}</p>}
          {s.to && <p>Lifts to <a href={atlasHref('node', s.to)}>{nodeName(g.world, s.to)}</a></p>}
          {s.serves && <p className="muted">Serves {s.serves}</p>}
          {s.note && <p className="muted">{s.note}</p>}
        </> : undefined}
      </Item>;
    })}</ul> : <p className="muted">None: {c.stock.length ? '' : 'with no structure, nothing can be stored here.'}</p>}

    {c.colonies.length > 0 && <><h3>Colonies</h3><ul className="atlas-list">{c.colonies.map(col =>
      <li key={col.id}>{pretty(col.id)} <span className="muted">· {col.crew_needed} crew · upkeep {Object.entries(col.upkeep_per_d).map(([k, q]) => `${q} t ${pretty(k)}/d`).join(', ')}</span></li>)}</ul></>}

    <h3>In store</h3>
    {c.stock.length ? <ul className="atlas-list">{c.stock.map(l => <li key={l.cargo}>{stockText(g, l.cargo, l.qty)}</li>)}</ul> : <p className="muted">Nothing.</p>}

    <h3>Idle cars</h3>
    {c.cars.length ? <ul className="atlas-list">{c.cars.map(car =>
      <Item key={car.id} head={<>{carName(car.type)} <span className="muted">· {car.id}</span></>}><Amounts g={g} of={car.contents} /></Item>)}</ul> : <p className="muted">None.</p>}

    <h3>Movers</h3>
    {c.movers.length ? <ul className="atlas-list">{c.movers.map(m =>
      <Item key={m.id} head={<>{moverName(m.class)} <span className="muted">· {m.id}{typeof m.at.pool === 'string' ? ` · pool ${pretty(m.at.pool)}` : ''}</span></>}>
        <p className="muted">Tanks</p><Amounts g={g} of={tanksByPropellant(m.class, m.tanks)} />
        {m.hold && <><p className="muted">Hold</p><Amounts g={g} of={m.hold} /></>}
      </Item>)}</ul> : <p className="muted">None.</p>}

    <h3>Routes from here</h3>
    {c.routes.length ? <ul className="atlas-list">{c.routes.map(r =>
      <li key={r.edge}><a href={atlasHref('node', r.to)}>{nodeName(g.world, r.to)}</a> <span className="muted">· {r.kind}</span></li>)}</ul> : <p className="muted">None.</p>}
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
