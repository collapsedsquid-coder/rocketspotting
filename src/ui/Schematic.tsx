import type { Id, World } from '../data/schema';
import { bodyName, groups, nodeName, nodesOf } from '../atlas';
import { NOTIONAL_REASON } from '../data/schema';
import { groupView, nodesIn, passId, trail, type SchematicView } from '../schematic';

// One pane of the schematic map. Not to scale: clarity first. Sized so two fit side by side.
//   here:      where the course is now (filled, tagged "here")
//   selected:  the place picked in this pane (thick ring)
//   reachable: places one leg away from here (green ring); views holding some show how many

const W = 480, H = 300;
/** Drawn as a lump: an asteroid, unless it's a dwarf planet, round under its own gravity (Ceres, Pluto). */
const lumpy = (b: { kind?: string; tags?: string[] } | undefined) => b?.kind === 'asteroid' && !b.tags?.includes('dwarf_planet');

export interface SchematicProps {
  world: World; view: SchematicView;
  here?: Id; selected?: Id; reachable?: Set<Id>;
  /** Left out: read-only. */
  onView?: (v: SchematicView) => void;
  onPick?: (node: Id) => void;
  /** Passes offered beside the orbits: for an orbit, whether it can be passed here (and why not), or
   *  undefined for no pass marker. A pass is picked as passId(orbit). */
  passes?: (node: Id) => { ok: boolean; why: string } | undefined;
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
function Disc({ x, y, r, label, label2, sub, m, onClick, asteroid, above }: {
  x: number; y: number; r: number; label: string; label2?: string; sub?: string; above?: boolean; m: ReturnType<typeof marks>; onClick?: () => void; asteroid?: boolean;
}) {
  const cls = ['disc', onClick ? 'click' : '', m.here ? 'here' : '', m.selected ? 'selected' : ''].join(' ');
  return <g className={cls} onClick={onClick} tabIndex={onClick ? 0 : undefined} onKeyDown={e => { if (onClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick(); } }}>
    <rect x={x - Math.max(r, 34)} y={y - r - 20} width={Math.max(r, 34) * 2} height={r * 2 + 58} fill="transparent" />
    {asteroid
      ? <>{[[-0.5, -0.2, 0.45], [0.35, -0.4, 0.35], [0.1, 0.45, 0.4]].map(([dx, dy, s], i) => <circle key={i} className="body" cx={x + dx * r} cy={y + dy * r} r={r * s} />)}</>
      : <circle className="body" cx={x} cy={y} r={r} />}
    {m.here && <text className="tag" x={x} y={above ? y + r + 14 : y - r - 8} textAnchor="middle">here</text>}
    {above ? <>
      {/* Above: one line of name (both words), and what it holds just under it. */}
      <text className="label" x={x} y={y - r - (sub ? 22 : 8)} textAnchor="middle">{label2 ? `${label} ${label2}` : label}</text>
      {sub && <text className="sub" x={x} y={y - r - 7} textAnchor="middle">{sub}</text>}
    </> : <>
      <text className="label" x={x} y={y + r + 16} textAnchor="middle">{label}</text>
      {label2 && <text className="label" x={x} y={y + r + 31} textAnchor="middle">{label2}</text>}
      {sub && <text className="sub" x={x} y={y + r + (label2 ? 45 : 30)} textAnchor="middle">{sub}</text>}
    </>}
    {m.reach > 0 && <g className="badge"><circle cx={x + r * 0.8} cy={y - r * 0.8} r={9} /><text x={x + r * 0.8} y={y - r * 0.8 + 4} textAnchor="middle">{m.reach}</text></g>}
  </g>;
}

function SystemView(p: SchematicProps) {
  const gs = groups(p.world);
  // Planets on the lower line, asteroid groups on an upper one, each where it falls in distance from
  // the Sun, so the belts sit between the planets they lie between.
  // The planets spread evenly along their line; a belt sits halfway between the planets either side
  // of it (or past the last, for one beyond them), so the planets get all the room their names need.
  const x0 = 70, x1 = W - 34;
  const planets = gs.filter(g => g.primary), beyond = !gs[gs.length - 1]?.primary;
  const pStep = planets.length > 1 ? (x1 - (beyond ? 46 : 0) - x0) / (planets.length - 1) : 0;
  const px = new Map(planets.map((g, i) => [g.id, planets.length > 1 ? x0 + i * pStep : (x0 + x1) / 2]));
  const xOf = (i: number): number => {
    const g = gs[i];
    if (g.primary) return px.get(g.id)!;
    const before = [...gs.slice(0, i)].reverse().find(x => x.primary), after = gs.slice(i + 1).find(x => x.primary);
    return before && after ? (px.get(before.id)! + px.get(after.id)!) / 2 : before ? x1 : x0;
  };
  const hasBelts = gs.some(g => !g.primary);
  const yPlanets = hasBelts ? H / 2 + 40 : H / 2 - 10, yBelts = H / 2 - 60;
  return <>
    <circle className="sun" cx={-60} cy={H / 2 - 10} r={hasBelts ? 120 : 90} />
    <text className="sub" x={8} y={H - 14}>Sun</text>
    <line className="axis" x1={40} y1={yPlanets} x2={W} y2={yPlanets} />
    {hasBelts && <line className="axis belt-axis" x1={40} y1={yBelts} x2={W} y2={yBelts} />}
    {gs.map((g, i) => {
      const x = xOf(i);
      const v = groupView(p.world, g.id);
      const name = g.name.replace(/ system$/, '');
      const sp = name.indexOf(' ');
      const [l1, l2] = name.length > 9 && sp > 0 ? [name.slice(0, sp), name.slice(sp + 1)] : [name, undefined];
      const moons = g.bodies.length > 1 && g.primary ? `${g.bodies.length - 1} moon${g.bodies.length > 2 ? 's' : ''}` : undefined;
      // Crowded lines: every other name above its disc, so neighbours' names don't run together.
      const kin = gs.filter(x => !!x.primary === !!g.primary), k = kin.indexOf(g);
      const above = kin.length > 6 ? k % 2 === 1 : !g.primary && kin.length > 2 ? k % 2 === 0 : false;
      return <Disc key={g.id} above={above} x={x} y={g.primary ? yPlanets : yBelts} r={g.primary ? (g.bodies.length > 1 ? 16 : 12) : 13} asteroid={!g.primary}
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
  // Many moons: a smaller planet and moons in several rows, filled down each column and then across,
  // each a little right of the one before it, so left to right is still nearest to furthest.
  // A belt of many asteroids: two rows the same way, nearest the Sun on the left.
  const PER_ROW = primary ? 4 : 5;
  const rows = Math.max(1, Math.ceil(rest.length / PER_ROW));
  const cols = Math.ceil(rest.length / rows);
  const crowded = rows > 1 || rest.length > 4;
  const pr = crowded ? 38 : 52, px = crowded ? 60 : 90;
  const x0 = primary ? (crowded ? 145 : 200) : 70, x1 = W - (crowded ? 40 : 50);
  const span = (cols - 1) + (rows - 1) / rows; // in columns
  const step = span > 0 ? (x1 - x0) / span : 0;
  const nudge = step / rows;
  // A lone moon has no spacing to scale by (step is 0): full size.
  const mr = primary ? (step > 0 ? Math.min(20, step * 0.3) : 20) : 16;
  const rowH = Math.min(84, (H - 60) / rows);
  const rowY = (k: number) => y + (k - (rows - 1) / 2) * rowH;
  return <>
    {primary && <>
      {Array.from({ length: rows }, (_, k) => <line key={k} className="axis" x1={px} y1={rowY(k)} x2={W} y2={rowY(k)} />)}
      <Disc x={px} y={y} r={pr} label={bodyName(p.world, primary.id)} m={marks(p, { level: 'body', body: primary.id })} onClick={open(primary.id)} />
    </>}
    {rest.map((b, i) => {
      const row = i % rows, col = Math.floor(i / rows);
      return <Disc key={b.id} x={rest.length > 1 ? x0 + col * step + row * nudge : (x0 + x1) / 2} y={rowY(row)} r={b.tags?.includes('minor') ? mr * 0.7 : mr} asteroid={lumpy(b)}
        label={bodyName(p.world, b.id)} m={marks(p, { level: 'body', body: b.id })} onClick={open(b.id)} />;
    })}
  </>;
}

function BodyView(p: SchematicProps & { body: Id }) {
  const b = p.world.bodies.find(x => x.id === p.body);
  // Orbits trains only pass through (a throw's apex, the fall from the Moon) are reached only in special
  // ways, never plotted to: not shown.
  const ns = nodesOf(p.world, p.body).filter(n => !n.pass_through);
  const ground = ns.filter(n => n.kind === 'surface' || n.kind === 'atmosphere');
  const rings = ns.filter(n => n.kind === 'orbit' || n.kind === 'asteroid');
  const lpoints = ns.filter(n => n.kind === 'lpoint');
  const small = b?.kind === 'asteroid', lump = lumpy(b);
  const inset = lpoints.length > 0;
  const cx = inset ? 100 : 130, cy = H / 2 + 10, r = small ? 26 : 46;
  const gap = Math.min(30, (H / 2 - r - 20) / Math.max(1, rings.length));
  const pick = (id: Id) => p.onPick && (() => p.onPick!(id));
  return <>
    {lump
      ? <path className="body" d={`M${cx - r},${cy} q${r * 0.2},${-r * 1.1} ${r},${-r * 0.9} q${r * 1.1},${r * 0.1} ${r * 0.9},${r} q${-r * 0.2},${r * 1.1} ${-r},${r * 0.85} q${-r},${-r * 0.1} ${-r * 0.9},${-r * 0.95}z`} />
      : <circle className="body" cx={cx} cy={cy} r={r} />}
    <text className="body-name" x={cx} y={cy + 5} textAnchor="middle">{b?.name ?? p.body}</text>
    {rings.map((n, i) => {
      const rr = r + gap * (i + 1);
      const a = (inset ? -62 - 14 * i : -35 - 18 * i) * Math.PI / 180;
      // Its pass, on the same ring further round (below right): a hollow marker, picked as a place of its own.
      const ps = p.passes?.(n.id), pa = (inset ? 50 + 14 * i : 35 + 18 * i) * Math.PI / 180;
      return <g key={n.id}>
        <circle className="ring" cx={cx} cy={cy} r={rr} />
        <Place {...p} id={n.id} name={nodeName(p.world, n.id)} x={cx + rr * Math.cos(a)} y={cy + rr * Math.sin(a)} onClick={pick(n.id)} />
        {ps && <Place {...p} id={passId(n.id)} name={`${nodeName(p.world, n.id)} pass`} label="pass" x={cx + rr * Math.cos(pa)} y={cy + rr * Math.sin(pa)} size={5}
          pass blocked={ps.ok ? undefined : ps.why} onClick={ps.ok ? pick(passId(n.id)) : undefined} />}
      </g>;
    })}
    {ground.map((n, i) => {
      const a = (90 + 40 * i) * Math.PI / 180; // the surface at the bottom, clear of the orbits' labels
      const rr = n.kind === 'atmosphere' ? r - 8 : r;
      return <Place key={n.id} {...p} id={n.id} name={nodeName(p.world, n.id)} x={cx + rr * Math.cos(a)} y={cy + rr * Math.sin(a)} onClick={pick(n.id)} labelBelow square />;
    })}
    {lpoints.length > 0 && <LagrangeInset {...p} body={p.body} lpoints={lpoints} pick={pick} />}
    {ns.length === 0 && <text className="sub" x={cx} y={cy + r + 24} textAnchor="middle">no places here</text>}
  </>;
}

/**
 * A body's Lagrange points, laid out in their real arrangement (not to scale) in an inset: the parent
 * at the centre, the body on its orbit to the right, L1 between them, L2 beyond the body, L3 opposite,
 * L4 leading 60° ahead (above, the body moving anticlockwise) and L5 trailing 60° behind (below).
 */
function LagrangeInset(p: SchematicProps & { body: Id; lpoints: { id: Id }[]; pick: (id: Id) => (() => void) | undefined }) {
  const b = p.world.bodies.find(x => x.id === p.body);
  const parent = b?.parent ? bodyName(p.world, b.parent) : 'Sun';
  const cx = 350, cy = H / 2 + 10, R = 76;
  const at: Record<number, [number, number]> = {
    1: [cx + R - 24, cy], 2: [cx + R + 24, cy], 3: [cx - R, cy],
    4: [cx + R * Math.cos(Math.PI / 3), cy - R * Math.sin(Math.PI / 3)], 5: [cx + R * Math.cos(Math.PI / 3), cy + R * Math.sin(Math.PI / 3)],
  };
  const num = (id: Id) => Number(/l([1-5])\b/i.exec(nodeName(p.world, id))?.[1] ?? /l([1-5])$/i.exec(id)?.[1] ?? 0);
  const placed = p.lpoints.filter(n => at[num(n.id)]);
  // A notional point is shown, dimmed, so it isn't thought forgotten, but can't be picked.
  const notional = (id: Id) => !!p.world.nodes.find(x => x.id === id)?.notional;
  const other = p.lpoints.filter(n => !at[num(n.id)]);
  return <g className="inset">
    <rect className="inset-box" x={cx - R - 34} y={cy - R - 40} width={2 * R + 80} height={2 * R + 74} rx={8} />
    <text className="sub" x={cx - R - 26} y={cy - R - 24}>{parent}–{b?.name ?? p.body} Lagrange points</text>
    <circle className="ring" cx={cx} cy={cy} r={R} />
    <circle className="body" cx={cx} cy={cy} r={13} />
    <text className="sub" x={cx} y={cy + 26} textAnchor="middle">{parent}</text>
    <circle className="body" cx={cx + R} cy={cy} r={6} />
    <text className="sub" x={cx + R + 4} y={cy + 36} textAnchor="middle">{b?.name}</text>
    <path className="dir" d={`M${cx + R * Math.cos(-0.35)},${cy + R * Math.sin(-0.35)} A${R},${R} 0 0 0 ${cx + R * Math.cos(-0.6)},${cy + R * Math.sin(-0.6)}`} markerEnd="url(#arrow)" />
    <defs><marker id="arrow" viewBox="0 0 6 6" refX="3" refY="3" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L6,3 L0,6 z" className="dir-head" /></marker></defs>
    {placed.map(n => { const k = num(n.id); const [x, y] = at[k];
      return <Place key={n.id} {...p} id={n.id} name={nodeName(p.world, n.id)} label={`L${k}`} x={x} y={y} size={5}
        onClick={notional(n.id) ? undefined : p.pick(n.id)} notional={notional(n.id)} diamond labelAbove={k === 2} labelBelow={k === 1} labelLeft={k === 3} />; })}
    {other.map((n, i) => <Place key={n.id} {...p} id={n.id} name={nodeName(p.world, n.id)} x={cx - R - 20} y={cy + R + 20 + i * 18} size={5} onClick={notional(n.id) ? undefined : p.pick(n.id)} notional={notional(n.id)} diamond />)}
  </g>;
}

/** A place you can pick: a marker and its name. */
function Place(p: SchematicProps & { id: Id; name: string; x: number; y: number; onClick?: () => void; label?: string; size?: number; labelLeft?: boolean; labelAbove?: boolean; labelBelow?: boolean; square?: boolean; diamond?: boolean; notional?: boolean;
  /** A pass marker (hollow); with blocked, why it can't be picked here (dimmed). */
  pass?: boolean; blocked?: string }) {
  const here = p.here === p.id, sel = p.selected === p.id, reach = p.reachable?.has(p.id);
  const cls = ['place', p.onClick ? 'click' : '', here ? 'here' : '', sel ? 'selected' : '', reach ? 'reach' : '', p.notional || p.blocked ? 'notional' : '', p.pass ? 'pass' : ''].join(' ');
  const s = p.size ?? 7;
  return <g className={cls} onClick={p.onClick} tabIndex={p.onClick ? 0 : undefined} aria-label={p.name}
    onKeyDown={e => { if (p.onClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); p.onClick(); } }}>
    <title>{p.notional ? `${p.name}. ${NOTIONAL_REASON}` : p.blocked ? `${p.name}: ${p.blocked}` : p.pass ? `${p.name}: don't stop here, pass through (burning at this height)` : p.name}</title>
    <circle cx={p.x} cy={p.y} r={p.size ? 12 : 18} fill="transparent" />
    {sel && <circle className="sel-ring" cx={p.x} cy={p.y} r={s + 5} />}
    {p.diamond ? <rect className="mark" x={p.x - s} y={p.y - s} width={s * 2} height={s * 2} transform={`rotate(45 ${p.x} ${p.y})`} />
      : p.square ? <rect className="mark" x={p.x - s} y={p.y - s} width={s * 2} height={s * 2} rx={2} />
      : <circle className="mark" cx={p.x} cy={p.y} r={s} />}
    <text className="label" x={p.labelAbove || p.labelBelow ? p.x : p.labelLeft ? p.x - s - 7 : p.x + s + 7} y={p.labelAbove ? p.y - s - 7 : p.labelBelow ? p.y + s + 16 : p.y + 4} textAnchor={p.labelAbove || p.labelBelow ? 'middle' : p.labelLeft ? 'end' : 'start'}>{p.label ?? p.name}{here ? ' · here' : ''}</text>
  </g>;
}
