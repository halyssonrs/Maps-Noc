import { useMemo, useState } from 'react';
import type { Asset, Inventory } from './inventory';
import { handleId, type BoxNode, type Group, type Terminal, type spliceDiagram } from './spliceDiagram';

type SavedDiagram = ReturnType<typeof spliceDiagram>;
type Column = 0 | 1;
type Jack = { x: number; y: number };
type SheetRow =
  | { kind: 'group'; y: number; label: string; color?: string }
  | { kind: 'terminal'; y: number; terminal: Terminal }
  | { kind: 'note'; y: number; label: string };

const left = 20, right = 702, width = 318, canvasWidth = right + width + 20;
const rowHeight = 23, cardHeader = 48, firstY = 47;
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

function drawLayout(diagram: SavedDiagram, showAll: boolean) {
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
        group.terminals.filter(terminal => hasRelevant ? relevant(terminal) : freeShown++ < 12);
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
    if (data.cableSides?.includes('source')) addCard(id, data, 0);
    else if (data.cableSides?.includes('target')) addCard(id, data, 1);
    else addCard(id, data, cursor[0] <= cursor[1] ? 0 : 1);
  }
  for (const { id, data } of diagram.nodes) {
    if (data.category === 'cable') continue;
    if (data.category === 'box' && cables.length && !data.groups.some(group => group.terminals.length)) continue;
    addCard(id, data, cursor[0] <= cursor[1] ? 0 : 1);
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

export function CtoSchematic({ box, data, diagram, dirty }: {
  box: Asset; data: Inventory; diagram: SavedDiagram; dirty: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const [highlight, setHighlight] = useState('');
  const { cards, jacks, used, height, hidden } = useMemo(() => drawLayout(diagram, showAll), [diagram, showAll]);
  const nodes = useMemo(() => new Map(diagram.nodes.map(node => [node.id, node.data.label])), [diagram.nodes]);
  const pole = data.assets.find(item => item.id === box.mount_id && item.kind === 'pole');
  const pop = data.sites.find(item => item.id === box.site_id);
  const options = diagram.edges.map(edge => ({
    id: edge.id, kind: edge.data?.label ?? 'Ligação óptica',
    from: edge.data?.references?.source ?? `${nodes.get(edge.source)} · ${diagram.handles.get(edge.sourceHandle ?? '')?.terminal.label}`,
    to: edge.data?.references?.target ?? `${nodes.get(edge.target)} · ${diagram.handles.get(edge.targetHandle ?? '')?.terminal.label}`,
  }));
  const active = options.find(edge => edge.id === highlight);
  const activeEdge = active && diagram.edges.find(edge => edge.id === active.id);
  const activeHandles = new Set([activeEdge?.sourceHandle, activeEdge?.targetHandle]);
  const cableCount = cards.filter(card => card.node.category === 'cable').length;
  const splitterCount = cards.filter(card => card.node.asset?.kind === 'splitter').length;
  const canExpand = hidden > 0 || showAll;
  return <section className="cto-sheet" aria-label="Esquema técnico de conexões">
    <div className="cto-sheet-paper">
      <header className="cto-sheet-heading">
        <div><p className="cto-sheet-kicker">{box.kind === 'cto' ? 'Terminal de atendimento · CTO' : 'Caixa de emenda'}</p>
          <h2>{box.code}</h2><p>{box.name}</p>
          <dl>
            <div><dt>Poste</dt><dd>{pole?.code ?? 'Não informado'}</dd></div>
            <div><dt>Modelo</dt><dd>{box.model ?? 'Não informado'}</dd></div>
            <div><dt>POP</dt><dd>{pop?.code ?? 'Não informado'}</dd></div>
          </dl>
        </div>
        <p className="cto-sheet-counts"><span><strong>{cableCount}</strong> cabos</span><span><strong>{splitterCount}</strong> splitters</span>
          <span><strong>{options.length}</strong> ligações salvas</span></p>
      </header>
      <div className="cto-sheet-controls">
        <div className="cto-sheet-legend"><span><i /> Ligação salva</span><span><b /> Sem ligação desenhada</span><span>← → Sentido</span></div>
        {options.length > 0 && <label>Realçar ligação<select aria-label="Realçar ligação" value={active?.id ?? ''} onChange={event => setHighlight(event.target.value)}>
          <option value="">Todas as ligações</option>
          {options.map(edge => <option key={edge.id} value={edge.id}>{edge.kind}: {edge.from} → {edge.to}</option>)}
        </select></label>}
        {canExpand && <button type="button" aria-pressed={showAll} onClick={() => setShowAll(value => !value)}>
          {showAll ? 'Recolher fibras livres' : `Mostrar todas as fibras (+${hidden})`}
        </button>}
      </div>
      {dirty && <p className="cto-sheet-notice">O esquema mostra só as ligações salvas. As alterações continuam no rascunho do editor.</p>}
      {!options.length && <p className="cto-sheet-notice">
        {cableCount ? 'Cabos vinculados. Ainda não há ligações ópticas salvas nesta caixa.' :
          'Nenhum cabo vinculado. No mapa, abra um cabo e use Vincular pontas para associá-lo a esta caixa.'}
      </p>}
      {active && <p className="cto-sheet-active"><strong>{active.kind}:</strong> {active.from} → {active.to}</p>}
      <p className="cto-sheet-mobile">Deslize o desenho para ver os dois lados.</p>
      <div className="cto-sheet-scroll" tabIndex={0} aria-label="Área do desenho técnico">
        <svg className="cto-sheet-svg" width={canvasWidth} height={height} viewBox={`0 0 ${canvasWidth} ${height}`} role="img"
          aria-label={`Diagrama de fibras e portas da caixa ${box.code}`}>
          <text className="side-label" x={left} y="26">Cabos de entrada</text>
          <text className="side-label" x={right} y="26">Cabos de saída</text>
          {diagram.edges.map((edge, index) => {
            const a = jacks.get(edge.sourceHandle ?? ''), z = jacks.get(edge.targetHandle ?? '');
            if (!a || !z) return null;
            // Successive tracks stay between the inner faces of the two columns.
            const rail = canvasWidth / 2 + ((index % 19) - 9) * 14;
            return <path key={edge.id} className="cto-sheet-wire" data-edge={edge.id}
              data-highlight={active?.id === edge.id} data-muted={Boolean(active && active.id !== edge.id)}
              d={`M ${a.x} ${a.y} H ${rail} V ${z.y} H ${z.x}`}>
              <title>{options[index].from} → {options[index].to}</title>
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
                const directed = terminal.sides.length === 1 ? terminal.sides[0] === 'source' : undefined;
                const arrow = directed === undefined ? terminal.sides.length ? '↔' : '·' :
                  directed === (col === 0) ? '→' : '←';
                const activePort = terminal.sides.some(side => activeHandles.has(handleId(terminal.end, side)));
                return <g key={terminalKey(terminal)} data-terminal={terminal.label} data-status={status} data-active-port={activePort}>
                  <title>{terminal.label} · {status}{share ? ` · ${share}` : ''}</title>
                  <line x1={x + 9} x2={x + width - 9} y1={row.y + 11} y2={row.y + 11} stroke="#e1e9ed" />
                  <text className="port-label" x={labelX} y={row.y + 4}>{truncate([terminal.label, share].filter(Boolean).join(' · '), 23)}</text>
                  <text className="port-direction" x={arrowX} y={row.y + 4} textAnchor="middle">{arrow}</text>
                  <text className="port-status" x={statusX} y={row.y + 4}>{status}</text>
                  <rect className="cto-sheet-jack" x={jackX - 7} y={row.y - 5} width="13" height="10" rx="2"
                    fill={terminal.color ?? (connected ? '#40b47d' : '#ffffff')} stroke={connected ? '#087547' : '#667c84'} />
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
