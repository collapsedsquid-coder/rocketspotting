import type { Id, World } from '../data/schema';
import { bodyName, groups, nodeName, nodesOf } from '../atlas';
import { groupView, nodesIn, trail, type SchematicView } from '../schematic';

// One pane of the schematic map. Not to scale: clarity first. Sized so two fit side by side.
//   here:      where the course is now (filled, tagged "here")
//   selected:  the place picked in this pane (thick ring)
//   reachable: places one leg away from here (green ring); views holding some show how many

const W = 480, H = 300;

export interface SchematicProps {
  world: World; view: SchematicView;
  here?: Id; selected?: Id; reachable?: Set<Id>;
  /** Left out: read-only. */
  onView?: (v: SchematicView) => void;
  onPick?: (node: Id) => void;
}

export function Schematic(p: SchematicProps) {
  const crumbs = trail(p.world, p.view);
  return <div className={'schematic' + (p.onView ? '' : ' read-only')}>
    <div className="crumbs">{crumbs.map((c, i) => <span key={i}>{i > 0 && <span className="muted"> › </span>}
      {p.onView && i < crumbs.length - 1 ? <button className="link" onClick={() => p.onView!(c.view)}>{c.label}</button> : <strong>{c.label}</strong>}</span>)}</div>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={crumbs.map(c => c.label).join(' › ')}>
      {p.view.level === 'system' ? <SystemView {...p} /> : p.view.level === 'group' ? <GroupView {...p} group={p.view.group} /> : <BodyView {...p} body={p.view.body} />}
    </svg>
  </div>;
}

/** What a container (group or body) holds of the marks: here, the selection, places one leg away. */
function marks(p: SchematicProps, v: SchematicView) {
  const ids = new Set(nodesIn(p.world, v).map(n => n.id));
  return { here: !!p.here && ids.has(p.here), selected: !!p.selected && ids.has(p.selected), reach: [...(p.reachable ?? [])].filter(id => ids.has(id)).length };
}

/** A clickable body or group: a circle with its name, and its marks. */
function Disc({ x, y, r, label, label2, sub, m, onClick, asteroid }: {
  x: number; y: number; r: number; label: string; label2?: string; sub?: string; m: ReturnType<typeof marks>; onClick?: () => void; asteroid?: boolean;
}) {
  const cls = ['disc', onClick ? 'click' : '', m.here ? 'here' : '', m.selected ? 'selected' : ''].join(' ');
  return <g className={cls} onClick={onClick} tabIndex={onClick ? 0 : undefined} onKeyDown={e => { if (onClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick(); } }}>
    <rect x={x - Math.max(r, 34)} y={y - r - 20} width={Math.max(r, 34) * 2} height={r * 2 + 58} fill="transparent" />
    {asteroid
      ? <>{[[-0.5, -0.2, 0.45], [0.35, -0.4, 0.35], [0.1, 0.45, 0.4]].map(([dx, dy, s], i) => <circle key={i} className="body" cx={x + dx * r} cy={y + dy * r} r={r * s} />)}</>
      : <circle className="body" cx={x} cy={y} r={r} />}
    {m.here && <text className="tag" x={x} y={y - r - 8} textAnchor="middle">here</text>}
    <text className="label" x={x} y={y + r + 16} textAnchor="middle">{label}</text>
    {label2 && <text className="label" x={x} y={y + r + 31} textAnchor="middle">{label2}</text>}
    {sub && <text className="sub" x={x} y={y + r + (label2 ? 45 : 30)} textAnchor="middle">{sub}</text>}
    {m.reach > 0 && <g className="badge"><circle cx={x + r * 0.8} cy={y - r * 0.8} r={9} /><text x={x + r * 0.8} y={y - r * 0.8 + 4} textAnchor="middle">{m.reach}</text></g>}
  </g>;
}

function SystemView(p: SchematicProps) {
  const gs = groups(p.world);
  const x0 = 70, x1 = W - 40, step = gs.length > 1 ? (x1 - x0) / (gs.length - 1) : 0;
  return <>
    <circle className="sun" cx={-60} cy={H / 2 - 10} r={90} />
    <text className="sub" x={8} y={H / 2 + 100}>Sun</text>
    <line className="axis" x1={40} y1={H / 2 - 10} x2={W} y2={H / 2 - 10} />
    {gs.map((g, i) => {
      const x = gs.length > 1 ? x0 + i * step : (x0 + x1) / 2;
      const v = groupView(p.world, g.id);
      const name = g.name.replace(/ system$/, '');
      const sp = name.indexOf(' ');
      const [l1, l2] = name.length > 9 && sp > 0 ? [name.slice(0, sp), name.slice(sp + 1)] : [name, undefined];
      const moons = g.bodies.length > 1 && g.primary ? `${g.bodies.length - 1} moon${g.bodies.length > 2 ? 's' : ''}` : undefined;
      return <Disc key={g.id} x={x} y={H / 2 - 10} r={g.primary ? (g.bodies.length > 1 ? 18 : 14) : 14} asteroid={!g.primary}
        label={l1} label2={l2} sub={moons}
        m={marks(p, v.level === 'body' ? v : { level: 'group', group: g.id })} onClick={p.onView && (() => p.onView!(v))} />;
    })}
  </>;
}

function GroupView(p: SchematicProps & { group: Id }) {
  const g = groups(p.world).find(x => x.id === p.group);
  if (!g) return null;
  const primary = g.primary;
  const rest = g.bodies.filter(b => b.id !== primary?.id);
  const y = H / 2 - 10;
  const open = (body: Id) => p.onView && (() => p.onView!({ level: 'body', body }));
  const x0 = primary ? 200 : 70, x1 = W - 50, step = rest.length > 1 ? (x1 - x0) / (rest.length - 1) : 0;
  return <>
    {primary && <>
      <line className="axis" x1={90} y1={y} x2={W} y2={y} />
      <Disc x={90} y={y} r={52} label={bodyName(p.world, primary.id)} m={marks(p, { level: 'body', body: primary.id })} onClick={open(primary.id)} />
    </>}
    {rest.map((b, i) => <Disc key={b.id} x={rest.length > 1 ? x0 + i * step : (x0 + x1) / 2} y={y} r={primary ? 20 : 16} asteroid={b.kind === 'asteroid'}
      label={bodyName(p.world, b.id)} m={marks(p, { level: 'body', body: b.id })} onClick={open(b.id)} />)}
  </>;
}

function BodyView(p: SchematicProps & { body: Id }) {
  const b = p.world.bodies.find(x => x.id === p.body);
  const ns = nodesOf(p.world, p.body);
  const ground = ns.filter(n => n.kind === 'surface' || n.kind === 'atmosphere');
  const rings = ns.filter(n => n.kind === 'orbit' || n.kind === 'asteroid');
  const lpoints = ns.filter(n => n.kind === 'lpoint');
  const small = b?.kind === 'asteroid';
  const cx = 130, cy = H / 2 + 10, r = small ? 26 : 46;
  const gap = Math.min(30, (H / 2 - r - 20) / Math.max(1, rings.length));
  const pick = (id: Id) => p.onPick && (() => p.onPick!(id));
  return <>
    {small
      ? <path className="body" d={`M${cx - r},${cy} q${r * 0.2},${-r * 1.1} ${r},${-r * 0.9} q${r * 1.1},${r * 0.1} ${r * 0.9},${r} q${-r * 0.2},${r * 1.1} ${-r},${r * 0.85} q${-r},${-r * 0.1} ${-r * 0.9},${-r * 0.95}z`} />
      : <circle className="body" cx={cx} cy={cy} r={r} />}
    <text className="body-name" x={cx} y={cy + 5} textAnchor="middle">{b?.name ?? p.body}</text>
    {rings.map((n, i) => {
      const rr = r + gap * (i + 1);
      const a = (-35 - 18 * i) * Math.PI / 180;
      return <g key={n.id}>
        <circle className="ring" cx={cx} cy={cy} r={rr} />
        <Place {...p} id={n.id} name={nodeName(p.world, n.id)} x={cx + rr * Math.cos(a)} y={cy + rr * Math.sin(a)} onClick={pick(n.id)} />
      </g>;
    })}
    {ground.map((n, i) => {
      const a = (-90 - 40 * i) * Math.PI / 180;
      const rr = n.kind === 'atmosphere' ? r - 8 : r;
      return <Place key={n.id} {...p} id={n.id} name={nodeName(p.world, n.id)} x={cx + rr * Math.cos(a)} y={cy + rr * Math.sin(a)} onClick={pick(n.id)} labelAbove square />;
    })}
    {lpoints.length > 0 && <>
      <text className="sub" x={330} y={34}>Lagrange points</text>
      {lpoints.map((n, i) => <Place key={n.id} {...p} id={n.id} name={nodeName(p.world, n.id)} x={340} y={60 + i * Math.min(44, (H - 80) / lpoints.length)} onClick={pick(n.id)} diamond />)}
    </>}
    {ns.length === 0 && <text className="sub" x={cx} y={cy + r + 24} textAnchor="middle">no places here</text>}
  </>;
}

/** A place you can pick: a marker and its name. */
function Place(p: SchematicProps & { id: Id; name: string; x: number; y: number; onClick?: () => void; labelLeft?: boolean; labelAbove?: boolean; square?: boolean; diamond?: boolean }) {
  const here = p.here === p.id, sel = p.selected === p.id, reach = p.reachable?.has(p.id);
  const cls = ['place', p.onClick ? 'click' : '', here ? 'here' : '', sel ? 'selected' : '', reach ? 'reach' : ''].join(' ');
  const s = 7;
  return <g className={cls} onClick={p.onClick} tabIndex={p.onClick ? 0 : undefined} aria-label={p.name}
    onKeyDown={e => { if (p.onClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); p.onClick(); } }}>
    <circle cx={p.x} cy={p.y} r={18} fill="transparent" />
    {sel && <circle className="sel-ring" cx={p.x} cy={p.y} r={s + 6} />}
    {p.diamond ? <rect className="mark" x={p.x - s} y={p.y - s} width={s * 2} height={s * 2} transform={`rotate(45 ${p.x} ${p.y})`} />
      : p.square ? <rect className="mark" x={p.x - s} y={p.y - s} width={s * 2} height={s * 2} rx={2} />
      : <circle className="mark" cx={p.x} cy={p.y} r={s} />}
    <text className="label" x={p.labelAbove ? p.x : p.labelLeft ? p.x - s - 8 : p.x + s + 8} y={p.labelAbove ? p.y - s - 8 : p.y + 4} textAnchor={p.labelAbove ? 'middle' : p.labelLeft ? 'end' : 'start'}>{p.name}{here ? ' · here' : ''}</text>
  </g>;
}
