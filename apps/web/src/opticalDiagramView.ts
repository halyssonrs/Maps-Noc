import type { XYPosition } from '@xyflow/react';
import type { BoxNode } from './spliceDiagram';

type DocumentedEdge = { id: string; sourceHandle?: string | null; targetHandle?: string | null;
  data?: { pending?: boolean } };
type InternalLink = { from: string; to: string };
export const opticalTerminal = (handle: string) => handle.slice(0, handle.lastIndexOf(':'));

/** Follow the selected fiber in each direction separately. Walking upstream
 * into a splitter must not illuminate sibling branches on the way back out. */
export function documentedFiberPath(edges: readonly DocumentedEdge[], splits: readonly InternalLink[], fiberId?: number) {
  const selected = new Set<string>();
  const terminals = new Set<string>();
  if (fiberId === undefined) return { selected, terminals };
  const seed = `f:${fiberId}`;
  const forward = new Map<string, (InternalLink & { edge?: string })[]>();
  const reverse = new Map<string, (InternalLink & { edge?: string })[]>();
  function add(from: string, to: string, edge?: string) {
    const a = forward.get(from) ?? []; a.push({ from, to, edge }); forward.set(from, a);
    const z = reverse.get(to) ?? []; z.push({ from, to, edge }); reverse.set(to, z);
  }
  for (const edge of edges) {
    if (!edge.id.startsWith('edge:') || edge.data?.pending || !edge.sourceHandle || !edge.targetHandle) continue;
    add(opticalTerminal(edge.sourceHandle), opticalTerminal(edge.targetHandle), edge.id);
  }
  for (const split of splits) add(split.from, split.to);
  for (const [adjacency, end] of [[forward, 'to'], [reverse, 'from']] as const) {
    const seen = new Set([seed]);
    const queue = [seed];
    for (let i = 0; i < queue.length; i++) {
      const key = queue[i];
      terminals.add(key);
      for (const link of adjacency.get(key) ?? []) {
        if (link.edge) selected.add(link.edge);
        if (!seen.has(link[end])) { seen.add(link[end]); queue.push(link[end]); }
      }
    }
  }
  return { selected, terminals };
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
