import type { FeatureCollection } from 'geojson';
import { hasCopperModule } from './cabling';
import { cableMapColor } from './cableMapColors';
import type { CableRecord, Fiber, Inventory, InventoryLink, Port } from './inventory';

export type TraceDirection = 'upstream' | 'downstream';
export type TraceScope = TraceDirection | 'both';
export const traceScopes: Record<TraceScope, string> = { both: 'Ambos os sentidos', upstream: 'Até a OLT', downstream: 'Até as saídas e ONUs' };
type TraceEnd = { id: number; reason: string; outcome: 'olt' | 'onu' | 'gap' };
export const traceDirections = (scope: TraceScope): TraceDirection[] => scope === 'both' ? ['upstream', 'downstream'] : [scope];

export function indexCableTrace(data: Inventory) {
  const byId = <T extends { id: number }>(items: T[]) => new Map(items.map(item => [item.id, item]));
  const assets = byId(data.assets), ports = byId(data.ports), fibers = byId(data.fibers), cables = byId(data.cables);
  const capacity = new Map<number,number>(), templates = byId(data.cable_templates);
  for (const fiber of data.fibers) capacity.set(fiber.cable_id, (capacity.get(fiber.cable_id) ?? 0) + 1);
  function colorFor(cable: CableRecord) {
    return cableMapColor(capacity.get(cable.id) ?? templates.get(cable.template_id ?? -1)?.strand_count ?? 0, cable.map_color);
  }
  const before = new Map<number, InventoryLink[]>(), after = new Map<number, InventoryLink[]>();
  const fiberLinks = new Map<number, InventoryLink>();
  const links = byId(data.links);
  for (const link of data.links) {
    if (link.kind === 'fiber' && link.fiber_id !== null) fiberLinks.set(link.fiber_id, link);
    const optical = (id: number) => {
      const port = ports.get(id);
      return !port || (port.kind !== 'ethernet' && !hasCopperModule(port));
    };
    if (!optical(link.upstream_port_id) || !optical(link.downstream_port_id)) continue;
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
  function knownDownstream(ids: ReadonlySet<number>) {
    const boxes = new Map<number, Inventory['assets'][number]>();
    const terminals = new Set<number>();
    for (const id of ids) {
      const port = ports.get(id);
      const box = boxFor(port);
      if (box?.kind === 'cto') boxes.set(box.id, box);
      if (port && assets.get(port.asset_id)?.kind === 'ont' && port.direction === 'in') terminals.add(id);
    }
    const customerIds = new Set(data.services.filter(service => service.active && terminals.has(service.ont_port_id)).map(service => service.customer_id));
    return { ctos: [...boxes.values()], customers: data.customers.filter(customer => customerIds.has(customer.id)) };
  }
  function measureSegment(origin: number, direction: TraceDirection, meters: number) {
    if (!ports.has(origin) || !Number.isFinite(meters) || meters < 0) return { error: 'Informe a origem e uma distância válida.' };
    const index = direction === 'upstream' ? before : after;
    let at = origin, total = 0;
    const seen = new Set<number>();
    for (;;) {
      if (seen.has(at) || !ports.has(at)) return { error: 'Topologia incompleta ou inconsistente nesta posição.' };
      seen.add(at);
      const next = index.get(at) ?? [];
      if (!next.length) return { error: 'A distância ultrapassa o caminho documentado ou há uma lacuna na topologia.' };
      if (next.length > 1) return { error: 'O caminho se divide antes desta distância. Selecione uma origem no ramo medido.' };
      const link = next[0];
      if (link.kind === 'fiber') {
        const fiber = linkedFiber(link), cable = fiber && cables.get(fiber.cable_id);
        if (!cable?.geometry || cable.geometry.coordinates.length < 2) return { error: 'O trecho não tem traçado documentado.' };
        const measured = cable.measured_m;
        if (measured == null || !Number.isFinite(measured) || measured <= 0) {
          return { error: `Metragem física não cadastrada em ${cable.code}. Não é seguro projetar a distância neste trecho ou além dele.` };
        }
        const distance = measured + (cable.reserve_m ?? 0);
        if (meters <= total + distance) return { cable, distance, offset: meters - total };
        total += distance;
      }
      at = direction === 'upstream' ? link.upstream_port_id : link.downstream_port_id;
    }
  }
  function geometry(cable: CableRecord, path: NonNullable<ReturnType<typeof trace>>, scope: TraceScope = 'both'): FeatureCollection {
    const walks = traceDirections(scope).map(direction => path[direction]);
    return featuresFor(walks, [path.segment.upstream_port_id, path.segment.downstream_port_id], scope, cable, linkedFiber(path.segment)?.strand);
  }
  function featuresFor(walks: ReturnType<typeof walk>[], seedPorts: number[], scope: TraceScope, cable?: CableRecord, strand?: number): FeatureCollection {
    const cableIds = new Set(cable ? [cable.id] : []);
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
        properties: { kind: 'trace', cable: item.code, capacity_outline: true, trace_capacity_color: colorFor(item), ...(id === cable?.id ? {
          trace_seed: true, trace_scope: traceScopes[scope], strand,
        } : {}) },
      });
    }
    for (const id of [...seedPorts, ...walks.flatMap(walk => [...walk.ids])]) {
      const asset = assets.get(ports.get(id)?.asset_id ?? -1);
      if (!asset?.geometry || asset.kind === 'ont' || assetIds.has(asset.id)) continue;
      assetIds.add(asset.id);
      features.push({ type: 'Feature', properties: { kind: 'trace', asset: asset.code }, geometry: asset.geometry });
    }
    const gaps = new Map<number, { description: string; reason: string; geometry: NonNullable<Inventory['assets'][number]['geometry']> }>();
    for (const { ends } of walks) for (const end of ends) {
      if (end.outcome !== 'gap') continue;
      const port = ports.get(end.id);
      const asset = port && assets.get(port.asset_id);
      if (asset?.geometry && asset.kind !== 'ont') gaps.set(end.id, { description: description(port), reason: end.reason, geometry: asset.geometry });
    }
    for (const [id, { description: label, geometry, reason }] of gaps) features.push({
      type: 'Feature', geometry, properties: { kind: 'trace-gap', port_id: id, label, reason },
    });
    return { type: 'FeatureCollection', features };
  }
  function fromPort(origin: number, scope: TraceScope = 'downstream') {
    const originPort = ports.get(origin);
    if (!originPort || originPort.kind === 'ethernet' || hasCopperModule(originPort)) return undefined;
    const paths = traceDirections(scope).map(direction => walk(origin, direction));
    const map = featuresFor(paths, [origin], scope);
    return { map, downstream: knownDownstream(walk(origin, 'downstream').ids) };
  }
  return { ports, fiberLinks, before, after, description, boxFor, connectionLabel, trace, geometry, knownDownstream, measureSegment, fromPort, colorFor };
}
