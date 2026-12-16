import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Cable, GitBranch, House, Network, RadioTower, Router, Search, Server, X } from 'lucide-react';
import type { Inventory } from './inventory';
import type { Snapshot } from './noc';
import { networkKindLabel, type NetworkTarget } from './networkInspectorModel';
import {
  freshTopologySnapshot, topologyData, topologyEdgeLimit, topologyLayout, topologyNodeHeight, topologyNodeWidth,
  topologyPageSize, topologyState, topologyTraffic, type TopologyBackbone, type TopologyEdge, type TopologyNode, type TopologyState,
} from './logicalTopologyModel';
import './logicalTopology.css';

type Props = {
  initialSite?: number | null;
  inventory: Inventory | null;
  snapshot: Snapshot | null;
  stream: string;
  onClose: () => void;
  onInspect?: (target: NetworkTarget) => void;
};
const labels: Record<TopologyState, string> = { online: 'Online', offline: 'Offline', affected: 'Afetado', high: 'Carga alta', stale: 'Desatualizado', unavailable: 'Sem confirmação' };
const edgeLabels = { cable: 'Extremidades do cabo', ports: 'Portas conectadas', fiber: 'Ligação por fibra', backbone: 'Backbone' };
const targetOf = (row: TopologyNode): NetworkTarget => ({ kind: row.kind === 'site' ? 'site' : 'asset', id: row.id });
const DETAILS_PAGE = 24;
const iconOf = (node: TopologyNode) => node.kind === 'site' ? House : node.kind === 'router' ? Router
  : node.kind === 'olt' ? RadioTower : node.kind === 'switch' ? Network : ['cto', 'splice', 'odf', 'dio', 'splitter'].includes(node.kind) ? Cable : Server;
const format = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
function rate(value: number) {
  for (const [scale, unit] of [[1e9, 'Gbps'], [1e6, 'Mbps'], [1e3, 'kbps']] as const) {
    if (value >= scale) return `${format.format(value / scale)} ${unit}`;
  }
  return `${format.format(value)} bps`;
}

export function LogicalTopology({ initialSite = null, inventory, snapshot, stream, onClose, onInspect }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const [boardWidth, setBoardWidth] = useState(0);
  const [scalePreference, setScalePreference] = useState('auto');
  const title = useId();
  const [site, setSite] = useState<number | null>(initialSite);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [pick, setPick] = useState<{ type: 'node' | 'edge'; key: string } | null>(null);
  const [detailsPage, setDetailsPage] = useState(0);
  const [now, setNow] = useState(() => Date.now() / 1000);
  // Separate structural endpoints from frequently changing RX/TX samples.
  const backboneStructure = useMemo(() => JSON.stringify((snapshot?.backbone ?? []).map(({ id, code, site_a, site_z }) =>
    ({ id, code, site_a, site_z }))), [snapshot?.backbone]);
  const graph = useMemo(() => inventory && topologyData(inventory, JSON.parse(backboneStructure) as TopologyBackbone[]), [inventory, backboneStructure]);
  const siteId = site != null && graph?.nodes.has(`site:${site}`) ? site : null;
  const scope = useMemo(() => graph?.scope(siteId) ?? [], [graph, siteId]);
  const scopedKeys = useMemo(() => new Set(scope.map(row => row.key)), [scope]);
  const normalized = query.trim().toLocaleLowerCase('pt-BR');
  const filtered = useMemo(() => normalized ? scope.filter(row => row.search.includes(normalized)) : scope, [scope, normalized]);
  const safe = Math.min(page, Math.max(0, Math.ceil(filtered.length / topologyPageSize) - 1));
  const rows = useMemo(() => filtered.slice(safe * topologyPageSize, (safe + 1) * topologyPageSize), [filtered, safe]);
  const layout = useMemo(() => topologyLayout(rows, siteId == null), [rows, siteId]);
  const scale = scalePreference === 'auto' ? Math.min(1, Math.max(.65, (boardWidth || layout.width) / layout.width)) : Number(scalePreference);
  const visibleEdges = useMemo(() => {
    const found = new Map<string, TopologyEdge>();
    for (const { key } of rows) for (const edge of graph?.adjacency.get(key) ?? []) {
      if (layout.coords.has(edge.from) && layout.coords.has(edge.to)) found.set(edge.key, edge);
    }
    return [...found.values()];
  }, [rows, graph, layout.coords]);
  const presentEdges = visibleEdges.slice(0, topologyEdgeLimit);
  const fresh = freshTopologySnapshot(snapshot, stream, now);
  const monitored = useMemo(() => new Map(fresh && snapshot ? snapshot.backbone.map(row => [row.id, row]) : []), [fresh, snapshot]);
  const portStates = useMemo(() => new Map(fresh && snapshot ? snapshot.ports.map(row => [row.id, row.state]) : []), [fresh, snapshot]);
  const pickedNode = pick?.type === 'node' && scopedKeys.has(pick.key) ? graph?.nodes.get(pick.key) : undefined;
  const candidateEdge = pick?.type === 'edge' ? graph?.edges.get(pick.key) : undefined;
  const pickedEdge = candidateEdge && (scopedKeys.has(candidateEdge.from) || scopedKeys.has(candidateEdge.to)) ? candidateEdge : undefined;
  const nodeEdges = pickedNode ? graph?.adjacency.get(pickedNode.key) ?? [] : [];
  const nodePorts = pickedNode && pickedNode.kind !== 'site' ? graph?.portsByAsset.get(pickedNode.id) ?? [] : [];
  const dSize = pickedEdge ? pickedEdge.connections.length : Math.max(nodePorts.length, nodeEdges.length);
  const dPage = Math.min(detailsPage, Math.max(0, Math.ceil(dSize / DETAILS_PAGE) - 1));

  useEffect(() => {
    const element = board.current;
    if (!element) return;
    const resize = () => setBoardWidth(element.clientWidth);
    const observer = new ResizeObserver(resize);
    observer.observe(element); resize();
    return () => observer.disconnect();
  }, [Boolean(rows.length)]);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  useEffect(() => {
    const update = () => setNow(Date.now() / 1000);
    const id = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', update); };
  }, []);

  // Close while still connected so the native dialog restores opener focus.
  const close = () => { dialog.current?.close(); onClose(); };
  const choose = (type: 'node' | 'edge', key: string) => { setPick({ type, key }); setDetailsPage(0); };
  const switchScope = (next: number | null) => { setSite(next); setPage(0); setQuery(''); setPick(null); };
  const stateOf = (node: TopologyNode) => node.kind === 'site' || !fresh || !snapshot ? 'unavailable' : topologyState(snapshot.asset_states[node.id]);
  const describeEdge = (edge: TopologyEdge) => `${graph?.nodes.get(edge.from)?.label ?? ''} ↔ ${graph?.nodes.get(edge.to)?.label ?? ''}`;
  const traffic = pickedEdge?.kind === 'backbone' ? topologyTraffic(monitored.get(pickedEdge.id), now) : null;

  return <dialog ref={dialog} className="logical-topology" aria-labelledby={title} onCancel={event => { event.preventDefault(); close(); }}>
    <header className="logical-topology-header">
      <div><h2 id={title}><GitBranch size={20} aria-hidden="true" /> Topologia interativa</h2>
        <p>Inventário e vínculos cadastrados. O desenho não representa posição geográfica nem confirma continuidade óptica.</p></div>
      <button className="inv-secondary" type="button" aria-label="Fechar topologia" onClick={close}><X size={20} /></button>
    </header>
    <div className="logical-topology-toolbar">
      <label>Escopo <select value={siteId ?? ''} onChange={event => switchScope(event.target.value ? Number(event.target.value) : null)}>
        <option value="">Rede: POPs e backbone</option>
        {graph?.sites.map(row => <option key={row.key} value={row.id}>{row.label} · {row.name}</option>)}
      </select></label>
      <label><span><Search size={14} aria-hidden="true" /> Buscar na topologia</span>
        <input value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} maxLength={120} placeholder="Código, nome ou modelo" />
      </label>
      <label>Escala do diagrama <select value={scalePreference} onChange={event => setScalePreference(event.target.value)}>
        <option value="auto">Ajustar à largura</option><option value="0.75">75%</option>
        <option value="1">100%</option><option value="1.25">125%</option>
      </select></label>
      <span className="logical-topology-feed" data-state={fresh ? 'online' : 'unavailable'}>
        {fresh ? 'Telemetria ao vivo (Zabbix)' : snapshot?.zabbix?.mode === 'demo' ? 'Simulação: telemetria omitida' : 'Telemetria sem confirmação'}
      </span>
    </div>
    {!inventory ? <p role="status">Inventário indisponível.</p> : <>
      <div className="logical-topology-legend">
        <span><i /> Porta ou fibra ligada</span><span><i data-kind="cable" /> Pontas do cabo (sem testar continuidade)</span>
        <span><i data-kind="backbone" /> Backbone</span><span>Realce no enlace = tráfego RX/TX confirmado, sem indicar direção</span>
      </div>
      {siteId == null && inventory.backbone.length > 0 && graph && inventory.backbone.length > graph.backboneCount
        && <p className="logical-topology-note">Alguns enlaces não aparecem: os POPs das duas pontas precisam estar identificados no painel NOC.</p>}
      <div className="logical-topology-workspace">
        <section aria-label="Diagrama da rede" className="logical-topology-board">
          {!rows.length ? <p role="status">Nenhum elemento neste recorte.</p> : <>
            <div ref={board} className="logical-topology-scroll" tabIndex={0} aria-label="Área de rolagem do diagrama">
              <div className="logical-topology-scaled" style={{ width: layout.width * scale, height: layout.height * scale }}>
              <div className="logical-topology-grid" style={{ width: layout.width, height: layout.height, transform: `scale(${scale})` }}>
                <svg width={layout.width} height={layout.height} aria-hidden="true">
                  {presentEdges.map(edge => {
                    const a = layout.coords.get(edge.from)!, z = layout.coords.get(edge.to)!;
                    const x = a.x + topologyNodeWidth / 2, y = a.y + topologyNodeHeight / 2;
                    const xx = z.x + topologyNodeWidth / 2, yy = z.y + topologyNodeHeight / 2;
                    const mid = (x + xx) / 2;
                    const bend = edge.kind === 'cable' ? -18 : edge.kind === 'backbone' ? 18 : 0;
                    const path = x === xx ? `M${x},${y} C${x + 112 + bend},${y} ${xx + 112 + bend},${yy} ${xx},${yy}`
                      : `M${x},${y} C${mid},${y + bend} ${mid},${yy + bend} ${xx},${yy}`;
                    const live = edge.kind === 'backbone' ? topologyTraffic(monitored.get(edge.id), now) : null;
                    const highlighted = pick?.key === edge.key || (pick?.type === 'node' && (pick.key === edge.from || pick.key === edge.to));
                    return <g key={edge.key} data-kind={edge.kind} data-selected={highlighted || undefined}>
                      <path className="logical-topology-line" d={path} />
                      {live && live.load > 0 && <path className="logical-topology-pulse" data-high={live.load >= .8 || undefined} d={path} />}
                    </g>;
                  })}
                </svg>
                {rows.map(row => {
                  const Icon = iconOf(row);
                  const state = stateOf(row);
                  const position = layout.coords.get(row.key)!;
                  return <button key={row.key} type="button" className="logical-topology-node"
                    style={{ left: position.x, top: position.y, width: topologyNodeWidth, height: topologyNodeHeight }}
                    data-state={state} aria-pressed={pick?.key === row.key} onClick={() => choose('node', row.key)}>
                    <Icon size={19} aria-hidden="true" />
                    <span><strong title={row.label}>{row.label}</strong><small>{row.kind === 'site' ? 'POP' : networkKindLabel(row.kind)}
                      {row.kind !== 'site' ? ` · ${labels[state]}` : ''}</small></span>
                  </button>;
                })}
              </div>
              </div>
            </div>
            <div className="logical-topology-page" aria-label="Paginação do diagrama">
              <span>{rows.length} de {filtered.length} nós · {presentEdges.length} ligações neste quadro</span>
              {layout.width * scale > boardWidth && <span>Role o diagrama para explorar.</span>}
              {visibleEdges.length > topologyEdgeLimit && <span>Limite de ligações no quadro; abra o nó para conferir os vínculos.</span>}
              {filtered.length > topologyPageSize && <><button type="button" className="inv-secondary" disabled={!safe} onClick={() => setPage(safe - 1)}>Anterior</button>
                <button type="button" className="inv-secondary" disabled={(safe + 1) * topologyPageSize >= filtered.length} onClick={() => setPage(safe + 1)}>Próxima</button></>}
            </div>
          </>}
        </section>
        <aside className="logical-topology-detail" aria-label="Detalhes da topologia">
          {pickedNode ? <>
            <h3>{pickedNode.label}</h3><p>{pickedNode.name}</p>
            {pickedNode.kind !== 'site' && <p data-state={stateOf(pickedNode)}>Estado: {labels[stateOf(pickedNode)]}</p>}
            <div className="inv-actions">
              {pickedNode.kind === 'site' && pickedNode.id !== siteId && <button className="inv-primary" type="button" onClick={() => switchScope(pickedNode.id)}>Abrir topologia do POP</button>}
              {onInspect && <button className="inv-secondary" type="button" onClick={() => onInspect(targetOf(pickedNode))}>Explorar vínculos no mapa</button>}
            </div>
            <h4>Ligações cadastradas ({nodeEdges.length})</h4>
            {!nodeEdges.length && <p>Sem ligação entre nós documentada nesta vista.</p>}
            <ul>{nodeEdges.slice(dPage * DETAILS_PAGE, (dPage + 1) * DETAILS_PAGE).map(edge => <li key={edge.key}>
              <button type="button" onClick={() => choose('edge', edge.key)}>{edgeLabels[edge.kind]} · {edge.label}<small>{describeEdge(edge)}</small></button>
            </li>)}</ul>
            {!!nodePorts.length && <><h4>Portas cadastradas ({nodePorts.length})</h4>
              <ul>{nodePorts.slice(dPage * DETAILS_PAGE, (dPage + 1) * DETAILS_PAGE).map(port => {
                const state = topologyState(portStates.get(port.id));
                return <li key={port.id} data-state={state}>{onInspect
                  ? <button type="button" onClick={() => onInspect({ kind: 'port', id: port.id })}>{port.label}<small>{networkKindLabel(port.kind)} · {labels[state]}</small></button>
                  : <span>{port.label} · {labels[state]}</span>}</li>;
              })}</ul></>}
          </> : pickedEdge ? <>
            <h3>{pickedEdge.label}</h3><p>{edgeLabels[pickedEdge.kind]} · {describeEdge(pickedEdge)}</p>
            {pickedEdge.kind === 'backbone' && <p>{traffic ? `RX ${rate(traffic.rx)} · TX ${rate(traffic.tx)} · carga ${format.format(traffic.load * 100)}%` : 'Tráfego sem confirmação atual.'}</p>}
            {pickedEdge.kind === 'cable' && <p>Mostra apenas o cadastro das duas pontas. Não confirma que uma fibra tenha sido ligada.</p>}
            {pickedEdge.target && onInspect && <button className="inv-secondary" type="button" onClick={() => onInspect(pickedEdge.target!)}>Explorar cabo no mapa</button>}
            <ul>{pickedEdge.connections.slice(dPage * DETAILS_PAGE, (dPage + 1) * DETAILS_PAGE).map(connection => <li key={connection.id}>
              <span>{connection.from} ↔ {connection.to}{connection.strands != null ? ` · Fibra ${connection.strands}` : ''}</span>
            </li>)}</ul>
            <div className="inv-actions">{[pickedEdge.from, pickedEdge.to].map(key => {
              const row = graph?.nodes.get(key);
              return row && scopedKeys.has(key) && <button key={key} className="inv-secondary" type="button" onClick={() => choose('node', key)}>{row.label}</button>;
            })}</div>
          </> : <><h3>Explore a rede</h3><p>Selecione um nó para conferir portas, ligações e as evidências de estado. Para abrir equipamentos, escolha o POP.</p></>}
          {dSize > DETAILS_PAGE && <div className="inv-actions">
            <button type="button" className="inv-secondary" disabled={!dPage} onClick={() => setDetailsPage(dPage - 1)}>Detalhes anteriores</button>
            <button type="button" className="inv-secondary" disabled={(dPage + 1) * DETAILS_PAGE >= dSize} onClick={() => setDetailsPage(dPage + 1)}>Mais detalhes</button>
          </div>}
        </aside>
      </div>
    </>}
  </dialog>;
}

export default LogicalTopology;
