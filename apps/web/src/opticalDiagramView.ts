import type { XYPosition } from '@xyflow/react';
import { handleId, type BoxNode, type Terminal, type spliceDiagram } from './spliceDiagram';
import type { Inventory } from './inventory';

type DocumentedEdge = { id: string; sourceHandle?: string | null; targetHandle?: string | null;
  data?: { pending?: boolean } };
type InternalLink = { from: string; to: string; splitId?: number };
export type LocalDirection = 'upstream' | 'downstream';
export const opticalTerminal = (handle: string) => handle.slice(0, handle.lastIndexOf(':'));

/** Follow the selected fiber in each direction separately. Walking upstream
 * into a splitter must not illuminate sibling branches on the way back out. */
export function documentedFiberPath(edges: readonly DocumentedEdge[], splits: readonly InternalLink[], fiberId?: number) {
  const selected = new Set<string>();
  const terminals = new Set<string>();
  const stops: Record<LocalDirection, string[]> = { upstream: [], downstream: [] };
  const selectedSplits = new Set<number>();
  if (fiberId === undefined) return { selected, terminals, stops, selectedSplits };
  const seed = `f:${fiberId}`;
  const forward = new Map<string, (InternalLink & { edge?: string })[]>();
  const reverse = new Map<string, (InternalLink & { edge?: string })[]>();
  function add(from: string, to: string, edge?: string, splitId?: number) {
    const a = forward.get(from) ?? []; a.push({ from, to, edge, splitId }); forward.set(from, a);
    const z = reverse.get(to) ?? []; z.push({ from, to, edge, splitId }); reverse.set(to, z);
  }
  for (const edge of edges) {
    if (!edge.id.startsWith('edge:') || edge.data?.pending || !edge.sourceHandle || !edge.targetHandle) continue;
    add(opticalTerminal(edge.sourceHandle), opticalTerminal(edge.targetHandle), edge.id);
  }
  for (const split of splits) add(split.from, split.to, undefined, split.splitId);
  for (const [adjacency, end, direction] of [[forward, 'to', 'downstream'], [reverse, 'from', 'upstream']] as const) {
    const seen = new Set([seed]);
    const queue = [seed];
    for (let i = 0; i < queue.length; i++) {
      const key = queue[i];
      terminals.add(key);
      const next = adjacency.get(key) ?? [];
      if (!next.length) stops[direction].push(key);
      for (const link of next) {
        if (link.edge) selected.add(link.edge);
        if (link.splitId != null) selectedSplits.add(link.splitId);
        if (!seen.has(link[end])) { seen.add(link[end]); queue.push(link[end]); }
      }
    }
  }
  return { selected, terminals, stops, selectedSplits };
}

type LocalDiagram = Pick<ReturnType<typeof spliceDiagram>, 'nodes' | 'edges' | 'handles'>;

export function diagramFiberIndex(diagram: LocalDiagram, data: Inventory, removed: ReadonlySet<number> = new Set()) {
  const fibers = new Map<number, { cableId: number; label: string; terminal: Terminal }>();
  const local = new Map<string, { node: BoxNode['data']; terminal: Terminal; label: string }>();
  for (const { data: node } of diagram.nodes) for (const group of node.groups) for (const terminal of group.terminals) {
    const key = opticalTerminal(handleId(terminal.end, 'source'));
    const tube = terminal.end.kind === 'fiber' && !group.title?.startsWith('Tubo ') ? 'Tubo não cadastrado' : group.title;
    const label = [node.label, tube, terminal.label].filter(Boolean).join(' · ');
    local.set(key, { node, terminal, label });
    if (terminal.end.kind === 'fiber' && node.cableId != null) fibers.set(terminal.end.fiber_id, { cableId: node.cableId, label, terminal });
  }
  const links = data.links.filter(link => !removed.has(link.id));
  const ports = new Map(data.ports.map(port => [port.id, port]));
  const assets = new Map(data.assets.map(asset => [asset.id, asset]));
  const segments = new Map(links.flatMap(link => link.kind === 'fiber' && link.fiber_id != null ? [[link.fiber_id, link] as const] : []));
  const upstreamConnections = new Set(links.map(link => link.downstream_port_id));
  const downstreamConnections = new Set(links.map(link => link.upstream_port_id));
  const splitLinks = links.flatMap(link => {
    if (link.kind !== 'split') return [];
    const from = `p:${link.upstream_port_id}`, to = `p:${link.downstream_port_id}`;
    return local.has(from) && local.get(from)?.node === local.get(to)?.node ? [{ from, to, splitId: link.id }] : [];
  });
  return {
    fibers,
    trace(fiberId?: number) {
      const path = documentedFiberPath(diagram.edges, splitLinks, fiberId);
      const branches = splitLinks.filter(link => path.selectedSplits.has(link.splitId)).map(link => {
        const input = local.get(link.from)!, output = local.get(link.to)!;
        const profile = output.node.profile;
        return { id: link.splitId, label: `${output.node.label} · ${input.terminal.label} → ${output.terminal.label}`,
          mode: profile?.mode === 'balanced' ? 'Balanceado' : profile?.mode === 'unbalanced' ? 'Desbalanceado' : 'Divisão cadastrada' };
      });
      const ends = (['upstream', 'downstream'] as const).flatMap(direction => path.stops[direction].map(key => {
        const upstream = direction === 'upstream', entry = local.get(key);
        const terminal = entry?.terminal;
        const segment = terminal?.end.kind === 'fiber' ? segments.get(terminal.end.fiber_id) : undefined;
        // A cable row is only an exit on its outward side. On the inward
        // side an unconnected fiber genuinely ends here, even with a cable.
        const outward = terminal?.sides.includes(upstream ? 'source' : 'target');
        const remote = outward && segment && ports.get(upstream ? segment.upstream_port_id : segment.downstream_port_id);
        const equipment = remote && assets.get(remote.asset_id);
        const connected = remote && (remote.editor_fiber_id == null ||
          (upstream ? upstreamConnections : downstreamConnections).has(remote.id));
        return { key, direction, label: entry?.label ?? key,
          next: connected && equipment ? `${equipment.code} · ${remote.label}` : undefined,
          pendingAt: remote && !connected && equipment ? equipment.code : undefined };
      }));
      return { ...path, branches, ends, gaps: new Set(ends.filter(end => !end.next).map(end => end.key)) };
    },
  };
}

export const opticalLayoutLimit = 500;

/** Layout is a reversible projection, not a topology or a database write. */
export function organizeOpticalNodes(nodes: readonly BoxNode[], heights: Readonly<Record<string, number>>): Record<string, XYPosition> {
  const column = (node: BoxNode) => node.data.category === 'box' ? 1 : node.data.category === 'component' ? 2
    : node.data.cableSides?.includes('source') ? 0 : 3;
  const ordered = [...nodes].sort((a, b) => column(a) - column(b) ||
    a.data.label.localeCompare(b.data.label, 'pt-BR', { numeric: true }) || a.id.localeCompare(b.id));
  const bottoms = [24, 24, 24, 24];
  return Object.fromEntries(ordered.map(node => {
    const col = column(node);
    const visibleTerminals = node.data.category === 'cable'
      ? (node.data.groups[0]?.terminals.length ?? 0)
      : node.data.groups.reduce((sum, group) => sum + group.terminals.length, 0);
    const height = heights[node.id] ?? (130 + 35 * node.data.groups.length + 29 * visibleTerminals);
    const y = bottoms[col];
    bottoms[col] += height + 44;
    return [node.id, { x: 24 + col * 326, y }];
  }));
}
