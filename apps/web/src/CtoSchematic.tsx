import { propagateOptical, type OpticalLevel } from './opticalPropagation';
import { opticalDbm, EnclosurePower } from './OpticalPowerPanel';
import { useMemo, useState, type ReactNode } from 'react';
import type { Asset, Inventory, LocationRecord } from './inventory';
import { diagramFiberIndex, opticalTerminal } from './opticalDiagramView';
import { LocalFiberSummary } from './LocalFiberSummary';
import { handleId, type BoxNode, type Group, type Terminal, type spliceDiagram } from './spliceDiagram';

type SavedDiagram = Pick<ReturnType<typeof spliceDiagram>, 'nodes' | 'edges' | 'handles'>;
type Column = 0 | 1;
type Jack = { x: number; y: number };
type SheetRow =
  | { kind: 'group'; y: number; label: string; color?: string }
  | { kind: 'terminal'; y: number; terminal: Terminal }
  | { kind: 'note'; y: number; label: string };

const left = 18, right = 690, width = 310, canvasWidth = right + width + 18;
const rowHeight = 22, cardHeader = 46, firstY = 41;
const truncate = (value: string, max = 39) => value.length > max ? `${value.slice(0, max - 1)}…` : value;
const terminalKey = (terminal: Terminal) => handleId(terminal.end, 'source');

function groupLabel(group: Group) {
  return [group.title, group.mark?.mark].filter(Boolean).join(' · ');
}

function profileDetails(node: BoxNode['data']) {
  const profile = node.profile;
  if (!profile || node.asset?.kind !== 'splitter') return node.detail;
  if (profile.mode === 'balanced') return `1:${profile.outputs} · balanceado`;
  if (profile.shares.length && profile.shares.length <= 4) {
    return `1:${profile.outputs} · ${profile.shares.map(value => `${value.toLocaleString('pt-BR')}%`).join(' / ')}`;
  }
  return `1:${profile.outputs} · ${profile.mode === 'unbalanced' ? 'desbalanceado' : 'personalizado'}`;
}

function drawLayout(diagram: SavedDiagram, showAll: boolean, station: boolean, focused?: number) {
  const used = new Set(diagram.edges.flatMap(edge => [edge.sourceHandle, edge.targetHandle]));
  const isUsed = (terminal: Terminal) => terminal.sides.some(side => used.has(handleId(terminal.end, side)));
  const jacks = new Map<string, Jack>();
  const cards: { id: string; node: BoxNode['data']; col: Column; x: number; y: number; height: number; rows: SheetRow[] }[] = [];
  const cursor = [firstY, firstY];
  let hidden = 0;

  function addCard(id: string, node: BoxNode['data'], col: Column) {
    const x = col === 0 ? left : right, y = cursor[col], jackX = col === 0 ? x + width : x;
    let position = y + cardHeader;
    let freeShown = 0;
    const rows: SheetRow[] = [];
    const all = node.groups.flatMap(group => group.terminals);
    const relevant = (terminal: Terminal) => isUsed(terminal) || Boolean(terminal.status && terminal.status !== 'free');
    const compact = !showAll && node.category === 'cable' && all.length > 24;
    const hasRelevant = compact && all.some(relevant);
    for (const group of node.groups) {
      const visible = !compact ? group.terminals :
        group.terminals.filter(terminal => (terminal.end.kind === 'fiber' && terminal.end.fiber_id === focused) || (hasRelevant ? relevant(terminal) : freeShown++ < 12));
      hidden += group.terminals.length - visible.length;
      if (group.title && visible.length) {
        rows.push({ kind: 'group', y: position + 14, label: groupLabel(group), color: group.mark?.color });
        position += 20;
      }
      for (const terminal of visible) {
        const py = position + rowHeight / 2;
        rows.push({ kind: 'terminal', y: py, terminal });
        for (const side of terminal.sides) jacks.set(handleId(terminal.end, side), { x: jackX, y: py });
        position += rowHeight;
      }
    }
    if (!rows.length) {
      rows.push({ kind: 'note', y: position + 14, label: node.category === 'cable' ? 'Sem fibras cadastradas' : 'Sem portas ópticas cadastradas' });
      position += rowHeight;
    }
    cursor[col] = position + 32;
    cards.push({ id, node, col, x, y, height: position - y + 6, rows });
  }

  // Both cable ends face the open wiring area; no wires cross over a card.
  const cables = diagram.nodes.filter(({ data }) => data.category === 'cable');
  for (const { id, data } of cables) {
    if (station) addCard(id, data, 0);
    else if (data.cableSides?.includes('source')) addCard(id, data, 0);
    else if (data.cableSides?.includes('target')) addCard(id, data, 1);
    else addCard(id, data, cursor[0] <= cursor[1] ? 0 : 1);
  }
  for (const { id, data } of diagram.nodes) {
    if (data.category === 'cable') continue;
    if (data.category === 'box' && cables.length && !data.groups.some(group => group.terminals.length)) continue;
    const kind = data.asset?.kind;
    if (station && (kind === 'dio' || kind === 'odf')) addCard(id, data, 1);
    else if (station && (kind === 'olt' || kind === 'router' || kind === 'switch')) addCard(id, data, 0);
    else addCard(id, data, cursor[0] <= cursor[1] ? 0 : 1);
  }
  return { cards, jacks, used, height: Math.max(...cursor, 164), hidden };
}

function portShare(node: BoxNode['data'], terminal: Terminal) {
  const profile = node.profile;
  if (!profile || !terminal.direction || terminal.direction === 'in') return undefined;
  const port = /^OUT-(\d+)$/i.exec(terminal.label);
  if (!port) return undefined;
  const share = profile.mode === 'balanced' ? 100 / profile.outputs : profile.shares[Number(port[1]) - 1];
  return share === undefined ? undefined : `${share.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
}

function wireType(label: string | undefined) {
  if (label === 'Fusão') return 'fusion';
  if (label === 'Passagem sem corte') return 'continuity';
  if (label === 'Terminação de fibra') return 'termination';
  if (label === 'Jumper PON') return 'pon';
  return 'jumper';
}

function wirePaths(diagram: SavedDiagram, jacks: ReadonlyMap<string, Jack>) {
  // Reuse a rail only when its vertical span doesn't overlap another same-side link.
  const railEnds = new Map<number, number[]>();
  const paths = new Map<string, string>();
  const visible = diagram.edges.flatMap(edge => {
    const a = jacks.get(edge.sourceHandle ?? ''), z = jacks.get(edge.targetHandle ?? '');
    return a && z ? [{ edge, a, z }] : [];
  }).sort((u, v) => Math.min(u.a.y, u.z.y) - Math.min(v.a.y, v.z.y));
  for (const { edge, a, z } of visible) {
    if (a.x !== z.x) {
      const run = (z.x - a.x) * .42;
      paths.set(edge.id, `M ${a.x} ${a.y} C ${a.x + run} ${a.y} ${z.x - run} ${z.y} ${z.x} ${z.y}`);
      continue;
    }
    const from = Math.min(a.y, z.y), to = Math.max(a.y, z.y);
    const rails = railEnds.get(a.x) ?? [];
    const vacant = rails.findIndex(end => end + 8 < from);
    const lane = vacant < 0 ? rails.length : vacant;
    rails[lane] = to;
    railEnds.set(a.x, rails);
    const dx = a.x === right ? -1 : 1;
    const reach = 16 + (right - left - width) * .42 * lane / (lane + 18);
    const rail = a.x + dx * reach, near = rail - dx * 9, bend = Math.min(9, (to - from) / 2);
    const dy = a.y <= z.y ? 1 : -1;
    paths.set(edge.id, `M ${a.x} ${a.y} H ${near} Q ${rail} ${a.y} ${rail} ${a.y + dy * bend} V ${z.y - dy * bend} Q ${rail} ${z.y} ${near} ${z.y} H ${z.x}`);
  }
  return paths;
}

export function CtoSchematic({ box, data, diagram, dirty, fiberId, onFiber, onTraceFiber }: {
  box: Asset; data: Inventory; diagram: SavedDiagram; dirty: boolean; fiberId?: number;
  onFiber: (id?: number) => void; onTraceFiber: (cableId: number, fiberId: number) => void;
}) {
  const power = useMemo(() => propagateOptical(data), [data]);
  const fiberIndex = useMemo(() => diagramFiberIndex(diagram, data), [diagram, data]);
  const fiberPath = useMemo(() => fiberIndex.trace(fiberId), [fiberIndex, fiberId]);
  const selectedFiber = fiberId == null ? undefined : fiberIndex.fibers.get(fiberId);
  const pole = data.assets.find(item => item.id === box.mount_id && item.kind === 'pole');
  const pop = data.sites.find(item => item.id === box.site_id);
  return <OpticalSchematic subject={box} diagram={diagram} dirty={dirty} powerPanel={<EnclosurePower data={data} box={box} />} powerLevels={power.levels}
    fiberFocus={{ id: selectedFiber && fiberId, select: onFiber, index: fiberIndex, path: fiberPath, trace: onTraceFiber }}
    heading={box.kind === 'cto' ? 'Terminal de atendimento · CTO' : 'Caixa de emenda'}
    metadata={[
      ['Poste', pole?.code ?? 'Não informado'], ['Modelo', box.model ?? 'Não informado'], ['POP', pop?.code ?? 'Não informado'],
    ]} />;
}

export function OpticalSchematic({ subject, diagram, heading, metadata, station = false, dirty = false, stationPanel, powerPanel, powerLevels, fiberFocus }: {
  fiberFocus?: { id?: number; select: (id?: number) => void; index: ReturnType<typeof diagramFiberIndex>;
    path: ReturnType<ReturnType<typeof diagramFiberIndex>['trace']>; trace: (cableId: number, fiberId: number) => void };
  subject: LocationRecord; diagram: SavedDiagram; heading: string; metadata: [string, string][];
  station?: boolean; dirty?: boolean; powerPanel?: ReactNode; powerLevels?: ReadonlyMap<number, OpticalLevel>;
  stationPanel?: (highlight: (id: string) => void) => ReactNode;
}) {
  const [showAll, setShowAll] = useState(false);
  const [highlight, setHighlight] = useState('');
  const { cards, jacks, used, height, hidden } = useMemo(() => drawLayout(diagram, showAll, station, fiberFocus?.id), [diagram, showAll, station, fiberFocus?.id]);
  const paths = useMemo(() => wirePaths(diagram, jacks), [diagram, jacks]);
  const nodes = useMemo(() => new Map(diagram.nodes.map(node => [node.id, node.data.label])), [diagram.nodes]);
  const options = diagram.edges.map(edge => ({
    id: edge.id, note: edge.data?.note, kind: edge.data?.label ?? 'Ligação óptica',
    from: edge.data?.references?.source ?? `${nodes.get(edge.source)} · ${diagram.handles.get(edge.sourceHandle ?? '')?.terminal.label}`,
    to: edge.data?.references?.target ?? `${nodes.get(edge.target)} · ${diagram.handles.get(edge.targetHandle ?? '')?.terminal.label}`,
  }));
  const active = options.find(edge => edge.id === highlight);
  const activeEdge = active && diagram.edges.find(edge => edge.id === active.id);
  const activeHandles = new Set([activeEdge?.sourceHandle, activeEdge?.targetHandle]);
  const cableCount = new Set(cards.flatMap(card => card.node.cableId ?? [])).size;
  const gearCount = station ? cards.filter(card => card.node.category !== 'cable').length :
    cards.filter(card => card.node.asset?.kind === 'splitter').length;
  const canExpand = hidden > 0 || showAll;
  return <section className={station ? "cto-sheet pop-optical-sheet" : "cto-sheet"} aria-label="Esquema técnico de conexões">
    <div className="cto-sheet-paper">
      <header className="cto-sheet-heading">
        <div><p className="cto-sheet-kicker">{heading}</p>
          <h2>{subject.code}</h2>{subject.name !== subject.code && <p>{subject.name}</p>}
          {metadata.length > 0 && <dl>{metadata.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
        </div>
        <p className="cto-sheet-counts"><span><strong>{cableCount}</strong> {cableCount === 1 ? 'cabo' : 'cabos'}</span>
          <span><strong>{gearCount}</strong> {station ? gearCount === 1 ? 'equipamento' : 'equipamentos' : gearCount === 1 ? 'splitter' : 'splitters'}</span>
          <span><strong>{options.length}</strong> {options.length === 1 ? 'ligação salva' : 'ligações salvas'}</span></p>
      </header>
      {stationPanel?.(setHighlight)}
      {powerPanel}
      <div className="cto-sheet-controls">
        <div className="cto-sheet-legend">
          <span><i data-wire="fusion" /> Fusão</span><span><i data-wire="termination" /> Fibra terminada</span>
          <span><i data-wire="jumper" /> Jumper</span><span><i data-wire="continuity" /> Passagem sem corte</span>{station && <span><i data-wire="pon" /> Jumper PON</span>}
          <span><b /> Sem ligação desenhada</span><span>← → Sentido</span></div>
        {fiberFocus && fiberFocus.index.fibers.size > 0 && <label>Destacar caminho da fibra
          <select value={fiberFocus.id ?? ''} onChange={event => {
            setHighlight('');
            fiberFocus.select(event.target.value ? Number(event.target.value) : undefined);
          }}><option value="">Sem destaque</option>
            {[...fiberFocus.index.fibers].map(([id, fiber]) => <option key={id} value={id}>{fiber.label}</option>)}
          </select></label>}
        {options.length > 0 && <label>Realçar ligação<select aria-label="Realçar ligação" value={active?.id ?? ''} onChange={event => { fiberFocus?.select(); setHighlight(event.target.value); }}>
          <option value="">Todas as ligações</option>
          {options.map(edge => <option key={edge.id} value={edge.id}>{edge.kind}: {edge.from} → {edge.to}</option>)}
        </select></label>}
        {canExpand && <button type="button" aria-pressed={showAll} onClick={() => setShowAll(value => !value)}>
          {showAll ? 'Recolher fibras livres' : `Mostrar todas as fibras (+${hidden})`}
        </button>}
      </div>
      {fiberFocus?.id != null && <><LocalFiberSummary index={fiberFocus.index} fiberId={fiberFocus.id} trace={fiberFocus.path} />
        <button type="button" className="inv-secondary" disabled={dirty} onClick={() => {
          const id = fiberFocus.id!;
          const fiber = fiberFocus.index.fibers.get(id);
          if (fiber) fiberFocus.trace(fiber.cableId, id);
        }}>Abrir rastreio desta fibra</button></>}
      {dirty && <p className="cto-sheet-notice">O esquema mostra só as ligações salvas. As alterações continuam no rascunho do editor.</p>}
      {!options.length && <p className="cto-sheet-notice">
        {station ? 'Nenhuma ligação desenhável neste POP. Cadastre as portas e as ligações em Conexões. Só as ligações salvas aparecem aqui.' : cableCount ? 'Cabos vinculados. Ainda não há ligações ópticas salvas nesta caixa.' :
          'Nenhum cabo vinculado. No mapa, abra um cabo e use Vincular pontas para associá-lo a esta caixa.'}
      </p>}
      {active && <p className="cto-sheet-active"><strong>{active.kind}:</strong> {active.from} → {active.to}{active.note && <span> · {active.note}</span>}</p>}
      <p className="cto-sheet-mobile">Deslize o desenho para ver os dois lados.</p>
      <div className="cto-sheet-scroll" tabIndex={0} aria-label="Área do desenho técnico">
        <svg className="cto-sheet-svg" width={canvasWidth} height={height} viewBox={`0 0 ${canvasWidth} ${height}`} role="img"
          aria-label={`Diagrama de fibras e portas ${station ? 'do POP' : 'da caixa'} ${subject.code}`}>
          <text className="side-label" x={left} y="26">{station ? 'Cabos e equipamentos' : 'Entrada e componentes'}</text>
          <text className="side-label" x={right} y="26">{station ? 'DIOs e equipamentos' : 'Saída e componentes'}</text>
          {diagram.edges.map((edge, index) => {
            const d = paths.get(edge.id);
            if (!d) return null;
            const option = options[index];
            const selected = fiberFocus?.id != null ? fiberFocus.path.selected.has(edge.id) : active?.id === edge.id;
            return <path key={edge.id} className="cto-sheet-wire" data-edge={edge.id} data-wire={wireType(option.kind)}
              data-highlight={selected} data-muted={Boolean((active || fiberFocus?.id != null) && !selected)}
              onClick={() => { fiberFocus?.select(); setHighlight(value => value === edge.id ? '' : edge.id); }} d={d}>
              <title>{option.from} → {option.to}{option.note ? ` · ${option.note}` : ''}</title>
            </path>;
          })}
          {cards.map(({ id, node, col, x, y, height, rows }) => {
            const jackX = col === 0 ? x + width : x;
            const labelX = x + (col === 0 ? 15 : 42);
            const statusX = x + (col === 0 ? 189 : 216);
            const arrowX = col === 0 ? jackX - 30 : jackX + 20;
            return <g key={id} data-component={id}>
              <rect className="cto-sheet-card" x={x} y={y} width={width} height={height} rx="4" />
              <rect className={`cto-sheet-card-header cto-sheet-${node.category}`} x={x + 1} y={y + 1} width={width - 2} height={42} rx="3" />
              <text className="card-title" x={x + 13} y={y + 17}>{truncate(node.label)}
                <title>{node.label}</title>
              </text>
              <text className="card-details" x={x + 13} y={y + 34}>{truncate(profileDetails(node), 47)}
                <title>{profileDetails(node)}</title>
              </text>
              {rows.map((row, index) => {
                if (row.kind === 'group') return <g key={`g:${index}`}>
                  {row.color && <rect x={labelX} y={row.y - 9} width="8" height="8" rx="1" fill={row.color} stroke="#486072" />}
                  <text className="tube-label" x={labelX + (row.color ? 13 : 0)} y={row.y}>{truncate(row.label, 42)}</text>
                </g>;
                if (row.kind === 'note') return <text className="port-status" key={`n:${index}`} x={labelX} y={row.y}>{row.label}</text>;
                const terminal = row.terminal;
                const connected = terminal.sides.some(side => used.has(handleId(terminal.end, side)));
                const status = terminal.status === 'maintenance' ? 'Manutenção' : terminal.status === 'reserved' ? 'Reservada' :
                  connected ? 'Ligada' : terminal.status === 'occupied' ? 'Terminada' : 'Livre';
                const share = portShare(node, terminal);
                const level = terminal.end.kind === 'port' ? powerLevels?.get(terminal.end.port_id) : undefined;
                const directed = terminal.sides.length === 1 ? terminal.sides[0] === 'source' : undefined;
                const arrow = directed === undefined ? terminal.sides.length ? '↔' : '·' :
                  directed === (col === 0) ? '→' : '←';
                const fiberKey = terminal.end.kind === 'fiber' ? terminal.end.fiber_id : undefined;
                const activePort = fiberFocus?.id != null ? fiberFocus.path.terminals.has(opticalTerminal(terminalKey(terminal))) :
                  terminal.sides.some(side => activeHandles.has(handleId(terminal.end, side)));
                const atGap = fiberFocus?.path.gaps.has(opticalTerminal(terminalKey(terminal)));
                return <g key={terminalKey(terminal)} data-terminal={terminal.label} data-status={status} data-active-port={activePort} data-route-gap={atGap} className={fiberFocus && fiberKey != null ? 'cto-sheet-fiber-select' : undefined}
                  onClick={fiberFocus && fiberKey != null ? () => { setHighlight(''); fiberFocus.select(fiberKey); } : undefined}>
                  <title>{terminal.label} · {status}{share ? ` · ${share}` : ''}{terminal.note ? ` · ${terminal.note}` : ''}{level?.dbm != null ? ` · ${opticalDbm(level)} estimados` : ''}</title>
                  <line x1={x + 9} x2={x + width - 9} y1={row.y + 11} y2={row.y + 11} stroke="#e1e9ed" />
                  <text className="port-label" x={labelX} y={row.y + 4}>{truncate([terminal.label, share].filter(Boolean).join(' · '), 23)}</text>
                  <text className="port-direction" x={arrowX} y={row.y + 4} textAnchor="middle">{arrow}</text>
                  <text className="port-status" x={statusX} y={row.y + 4}>{level?.dbm != null ? opticalDbm(level) : `${status}${terminal.note ? ' · ⓘ' : ''}`}</text>
                  <path className="cto-sheet-jack" transform={`translate(${jackX} ${row.y}) scale(${col === 0 ? 1 : -1} 1)`}
                    d="M -10 -6 H 1 V -3 H 6 V 3 H 1 V 6 H -10 Z"
                    fill={terminal.color ?? (connected ? '#43ba7e' : '#ffffff')} stroke={connected ? '#1a352e' : '#667c84'} />
                  {terminal.tracer && <rect x={jackX - 3} y={row.y - 4} width="3" height="8" fill={terminal.tracer} />}
                </g>;
              })}
            </g>;
          })}
        </svg>
      </div>
    </div>
  </section>;
}
