import type { FeatureCollection } from 'geojson';
import type { CableRecord, Fiber, Inventory, InventoryLink, Port } from './inventory';

export type TraceDirection = 'upstream' | 'downstream';
export type TraceScope = TraceDirection | 'both';
export const traceScopes: Record<TraceScope, string> = { both: 'Ambos os sentidos', upstream: 'Até a OLT', downstream: 'Até as saídas e ONUs' };
type TraceEnd = { id: number; reason: string; outcome: 'olt' | 'onu' | 'gap' };
export const traceDirections = (scope: TraceScope): TraceDirection[] => scope === 'both' ? ['upstream', 'downstream'] : [scope];

export function indexCableTrace(data: Inventory) {
  const byId = <T extends { id: number }>(items: T[]) => new Map(items.map(item => [item.id, item]));
  const assets = byId(data.assets), ports = byId(data.ports), fibers = byId(data.fibers), cables = byId(data.cables);
  const before = new Map<number, InventoryLink[]>(), after = new Map<number, InventoryLink[]>();
  const fiberLinks = new Map<number, InventoryLink>();
  const links = byId(data.links);
  for (const link of data.links) {
    if (link.kind === 'fiber' && link.fiber_id !== null) fiberLinks.set(link.fiber_id, link);
    for (const [index, id] of [[before, link.downstream_port_id], [after, link.upstream_port_id]] as const) {
      const entries = index.get(id);
      if (entries) entries.push(link);
      else index.set(id, [link]);
    }
  }
  const linkedFiber = (link?: InventoryLink) => link?.fiber_id != null ? fibers.get(link.fiber_id) : undefined;
  function connectionLabel(link: InventoryLink, direction?: TraceDirection) {
    const fiber = linkedFiber(link);
    const cable = fiber && cables.get(fiber.cable_id);
    if (fiber && cable) return `${cable.code} · FO ${fiber.strand}`;
    if (link.kind === 'split') return 'Divisão no splitter';
    if (link.continuous) return 'Passagem sem corte';
    if (link.kind === 'fiber') return 'Fibra cadastrada não disponível';
    if (link.splice_in_edge_id != null && link.splice_out_edge_id != null) {
      const related = direction && linkedFiber(links.get(direction === 'upstream' ? link.splice_in_edge_id : link.splice_out_edge_id));
      const otherCable = related && cables.get(related.cable_id);
      return related && otherCable ? `Fusão com ${otherCable.code} · FO ${related.strand}` : 'Fusão';
    }
    return 'Emenda ou jumper';
  }
  function description(port?: Port) {
    const asset = port && assets.get(port.asset_id);
    return port && asset ? `${asset.code} · ${port.label}` : 'Terminação não disponível';
  }
  function boxFor(port?: Port) {
    const asset = port && assets.get(port.asset_id);
    const box = asset?.mount_id ? assets.get(asset.mount_id) : undefined;
    if (asset?.kind === 'cto' || asset?.kind === 'splice') return asset;
    return box?.kind === 'cto' || box?.kind === 'splice' ? box : undefined;
  }
  function walk(start: number, direction: TraceDirection) {
    const upstream = direction === 'upstream';
    const index = upstream ? before : after;
    const steps: { from: number; to: number; link: InventoryLink }[] = [];
    const ends: TraceEnd[] = [];
    const ids = new Set([start]), queue = [start], seenEdges = new Set<number>();
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const id = queue[cursor];
      const port = ports.get(id);
      const asset = port && assets.get(port.asset_id);
      if (!asset) { ends.push({ id, reason: 'Porta ou equipamento não disponível', outcome: 'gap' }); continue; }
      const next = index.get(id) ?? [];
      if (!next.length) {
        const outcome = upstream && asset.kind === 'olt' && port.kind === 'pon' ? 'olt'
          : !upstream && asset.kind === 'ont' && port.direction === 'in' ? 'onu' : 'gap';
        const reason = outcome === 'olt' ? 'PON de origem' : outcome === 'onu' ? 'ONU de destino'
          : upstream ? 'Falta conexão registrada antes desta porta' : 'Falta conexão registrada depois desta porta';
        ends.push({ id, reason, outcome });
      }
      for (const link of next) {
        if (seenEdges.has(link.id)) continue;
        seenEdges.add(link.id);
        const to = upstream ? link.upstream_port_id : link.downstream_port_id;
        steps.push({ from: id, to, link });
        if (!ids.has(to)) { ids.add(to); queue.push(to); }
      }
    }
    return { steps, ends, ids };
  }
  function trace(fiber: Fiber) {
    const segment = fiberLinks.get(fiber.id);
    if (!segment) return undefined;
    return { segment, upstream: walk(segment.upstream_port_id, 'upstream'), downstream: walk(segment.downstream_port_id, 'downstream') };
  }
  function geometry(cable: CableRecord, path: NonNullable<ReturnType<typeof trace>>, scope: TraceScope = 'both'): FeatureCollection {
    const walks = traceDirections(scope).map(direction => path[direction]);
    const cableIds = new Set([cable.id]);
    for (const walk of walks) for (const { link } of walk.steps) {
      const fiber = linkedFiber(link);
      if (fiber) cableIds.add(fiber.cable_id);
    }
    const assetIds = new Set<number>();
    const features: FeatureCollection['features'] = [];
    for (const id of cableIds) {
      const item = cables.get(id);
      if (item) features.push({
        type: 'Feature', geometry: item.geometry,
        properties: { kind: 'trace', cable: item.code, ...(id === cable.id ? {
          trace_seed: true, trace_scope: traceScopes[scope], strand: linkedFiber(path.segment)?.strand,
        } : {}) },
      });
    }
    const seedPorts = [path.segment.upstream_port_id, path.segment.downstream_port_id];
    for (const id of [...seedPorts, ...walks.flatMap(walk => [...walk.ids])]) {
      const asset = assets.get(ports.get(id)?.asset_id ?? -1);
      if (!asset?.geometry || assetIds.has(asset.id)) continue;
      assetIds.add(asset.id);
      features.push({ type: 'Feature', properties: { kind: 'trace', asset: asset.code }, geometry: asset.geometry });
    }
    const gaps = new Map<number, { description: string; reason: string; geometry: NonNullable<Inventory['assets'][number]['geometry']> }>();
    for (const { ends } of walks) for (const end of ends) {
      if (end.outcome !== 'gap') continue;
      const port = ports.get(end.id);
      const asset = port && assets.get(port.asset_id);
      if (asset?.geometry) gaps.set(end.id, { description: description(port), reason: end.reason, geometry: asset.geometry });
    }
    for (const [id, { description: label, geometry, reason }] of gaps) features.push({
      type: 'Feature', geometry, properties: { kind: 'trace-gap', port_id: id, label, reason },
    });
    return { type: 'FeatureCollection', features };
  }
  return { ports, fiberLinks, before, after, description, boxFor, connectionLabel, trace, geometry };
}
