import { indexCableTrace } from './cableTrace';
import type { Asset, Fiber, Inventory, InventoryLink, Port } from './inventory';

export type CutScenario = { cableId: number; fiberId: number | null };
export type GraphGap = { portId: number; linkId?: number; reason: string; kind: 'incomplete' | 'ambiguous' };
export type DiagramNode = {
  port: Port; asset: Asset; root: number; parent: number | null; edge: InventoryLink | null; depth: number;
  incomingCto: Asset | undefined;
};
const passive = new Set(['dio', 'odf', 'cto', 'splice', 'splitter']);
const collator = new Intl.Collator('pt-BR', { numeric: true });

export function engineeringTopology(data: Inventory) {
  const trace = indexCableTrace(data);
  const assets = new Map(data.assets.map(asset => [asset.id, asset]));
  const cables = new Map(data.cables.map(cable => [cable.id, cable]));
  const fibers = new Map(data.fibers.map(fiber => [fiber.id, fiber]));
  const fibersByCable = new Map<number, Fiber[]>();
  for (const fiber of data.fibers) {
    const list = fibersByCable.get(fiber.cable_id) ?? [];
    list.push(fiber);
    fibersByCable.set(fiber.cable_id, list);
  }
  const activeServices = new Map<number, NonNullable<Inventory['services']>>();
  for (const service of data.services) {
    const port = trace.ports.get(service.ont_port_id);
    if (!service.active || !port || port.kind === 'ethernet' || port.direction !== 'in' ||
        assets.get(port.asset_id)?.kind !== 'ont') continue;
    const list = activeServices.get(port.id) ?? [];
    list.push(service);
    activeServices.set(port.id, list);
  }
  // Index only possible optical edges. Connections to other media are not
  // evidence of an optical path, but a conflicting entry remains a conflict.
  const roots = data.ports.filter(port => assets.get(port.asset_id)?.kind === 'olt'
    && port.kind === 'pon' && port.direction === 'out')
    .sort((a, b) => collator.compare(trace.description(a), trace.description(b)));
  const edgesByFiber = new Map<number, InventoryLink[]>();
  const edgesById = new Map(data.links.map(edge => [edge.id, edge]));
  for (const edge of data.links) {
    if (edge.kind !== 'fiber' || edge.fiber_id == null) continue;
    const list = edgesByFiber.get(edge.fiber_id) ?? [];
    list.push(edge);
    edgesByFiber.set(edge.fiber_id, list);
  }
  const nodeFor = new Map<number, DiagramNode>();
  const byRoot = new Map<number, { nodes: DiagramNode[]; gaps: GraphGap[] }>();
  const boxFor = (port: Port) => {
    const box = trace.boxFor(port);
    return box?.kind === 'cto' ? box : undefined;
  };
  function validBranch(port: Port, outgoing: InventoryLink[]) {
    return outgoing.length <= 1 || (assets.get(port.asset_id)?.kind === 'splitter' && port.direction === 'in' &&
      outgoing.every(link => link.kind === 'split'));
  }
  function validEdge(link: InventoryLink, from: Port, to: Port) {
    if (from.kind === 'ethernet' || to.kind === 'ethernet') return false;
    const asset = assets.get(to.asset_id);
    if (!asset || !(passive.has(asset.kind) || (asset.kind === 'ont' && to.direction === 'in'))) return false;
    if (link.kind === 'fiber') {
      const fiber = link.fiber_id != null ? fibers.get(link.fiber_id) : undefined;
      return !!fiber && cables.has(fiber.cable_id) && fiber.inventory_state !== "reserved" && fiber.inventory_state !== "maintenance" && fiber.status !== "reserved" && fiber.status !== "maintenance";
    }
    if (link.kind === 'split') return from.asset_id === to.asset_id && from.direction === 'in' && to.direction === 'out'
      && ['splitter', 'dio', 'odf'].includes(asset.kind);
    return link.kind === 'patch';
  }
  for (const root of roots) {
    const rootAsset = assets.get(root.asset_id)!;
    const result = { nodes: [] as DiagramNode[], gaps: [] as GraphGap[] };
    byRoot.set(root.id, result);
    if (trace.before.get(root.id)?.length) {
      result.gaps.push({ portId: root.id, reason: 'PON de saída também recebe ligação registrada.', kind: 'ambiguous' });
      continue;
    }
    const first: DiagramNode = { port: root, asset: rootAsset, root: root.id, parent: null, edge: null, depth: 0, incomingCto: undefined };
    nodeFor.set(root.id, first);
    result.nodes.push(first);
    // Parent-first traversal. Every port joins at most one valid rooted tree.
    for (let index = 0; index < result.nodes.length; index++) {
      const node = result.nodes[index];
      if (node.asset.kind === 'ont') continue;
      const outgoing = trace.after.get(node.port.id) ?? [];
      if (!outgoing.length) {
        if (node.port.direction === 'in' || node.depth === 0)
          result.gaps.push({ portId: node.port.id, reason: 'Continuidade não documentada após esta porta.', kind: 'incomplete' });
        continue;
      }
      if (!validBranch(node.port, outgoing)) {
        result.gaps.push({ portId: node.port.id, reason: 'Várias saídas incompatíveis com esta porta.', kind: 'ambiguous' });
        continue;
      }
      for (const link of outgoing) {
        const to = trace.ports.get(link.downstream_port_id);
        const fiberConflict = link.kind === 'fiber' && link.fiber_id != null &&
          (edgesByFiber.get(link.fiber_id)?.length ?? 0) > 1;
        if (!to || !validEdge(link, node.port, to)) {
          result.gaps.push({ portId: node.port.id, linkId: link.id, reason: 'Extremidade, mídia ou fibra inválida/não cadastrada.', kind: 'incomplete' });
          continue;
        }
        if (fiberConflict || trace.before.get(to.id)?.length !== 1 || nodeFor.has(to.id)) {
          result.gaps.push({ portId: to.id, linkId: link.id, reason: 'Múltiplas origens, fibra duplicada ou ciclo.', kind: 'ambiguous' });
          continue;
        }
        const box = boxFor(to), parentBox = boxFor(node.port);
        const child: DiagramNode = { port: to, asset: assets.get(to.asset_id)!, root: root.id, parent: node.port.id,
          edge: link, depth: node.depth + 1, incomingCto: box && box.id !== parentBox?.id ? box : undefined };
        nodeFor.set(to.id, child);
        result.nodes.push(child);
      }
    }
  }

  function simulate(cut: CutScenario) {
    const cableFibers = fibersByCable.get(cut.cableId) ?? [];
    const chosen = cut.fiberId == null ? cableFibers : cableFibers.filter(fiber => fiber.id === cut.fiberId);
    const cutIds = new Set(chosen.map(fiber => fiber.id));
    const affectedNodes = new Set<number>(), affectedCtos = new Map<number, Asset>(), reachedPons = new Set<number>();
    const customers = new Set<number>(), services = new Set<number>(), affectedCables = new Set<number>();
    const uncutCtos = new Set<number>();
    let validatedFibers = 0;
    const validCuts = new Set<number>();
    // Index all selected fibers, including those on an unrooted or ambiguous
    // route. Their possible downstream impact is reported separately.
    const uncertainFrontier = new Set<number>();
    for (const id of cutIds) {
      const links = edgesByFiber.get(id) ?? [];
      const edge = links[0];
      const target = edge && nodeFor.get(edge.downstream_port_id);
      if (links.length === 1 && edge && target?.edge?.id === edge.id) {
        validatedFibers++;
        validCuts.add(edge.id);
      } else for (const edge of links) uncertainFrontier.add(edge.downstream_port_id);
    }
    for (const { nodes, gaps } of byRoot.values()) {
      for (const node of nodes) {
        if ((node.edge && validCuts.has(node.edge.id)) || (node.parent != null && affectedNodes.has(node.parent))) {
          affectedNodes.add(node.port.id);
          reachedPons.add(node.root);
          if (node.edge?.kind === 'fiber' && node.edge.fiber_id != null) {
            const fiber = fibers.get(node.edge.fiber_id);
            if (fiber) affectedCables.add(fiber.cable_id);
          }
          if (node.incomingCto) affectedCtos.set(node.incomingCto.id, node.incomingCto);
          for (const service of activeServices.get(node.port.id) ?? []) {
            services.add(service.id);
            customers.add(service.customer_id);
          }
        } else if (node.incomingCto) uncutCtos.add(node.incomingCto.id);
      }
      for (const gap of gaps) {
        if (affectedNodes.has(gap.portId)) uncertainFrontier.add(gap.portId);
        if (gap.linkId != null) {
          const edge = edgesById.get(gap.linkId);
          if (edge && affectedNodes.has(edge.upstream_port_id)) uncertainFrontier.add(edge.downstream_port_id);
        }
      }
    }
    const queue = [...uncertainFrontier], seen = new Set(queue), uncertainCustomers = new Set<number>();
    const uncertainCtos = new Set<number>();
    for (let i = 0; i < queue.length; i++) {
      const port = trace.ports.get(queue[i]);
      const asset = port && assets.get(port.asset_id);
      if (!port || !asset || port.kind === 'ethernet') continue;
      if (asset.kind === 'ont' && port.direction === 'in') {
        for (const service of activeServices.get(port.id) ?? []) if (!customers.has(service.customer_id)) uncertainCustomers.add(service.customer_id);
      }
      const box = boxFor(port);
      if (box && !affectedCtos.has(box.id)) uncertainCtos.add(box.id);
      if (!passive.has(asset.kind)) continue;
      for (const edge of trace.after.get(port.id) ?? []) {
        const to = trace.ports.get(edge.downstream_port_id);
        if (!to || !validEdge(edge, port, to) || seen.has(to.id)) continue;
        seen.add(to.id);
        queue.push(to.id);
      }
    }
    return { affectedNodes, reachedPons, affectedCables, services: services.size, customers: customers.size,
      ctos: [...affectedCtos.values()].map(asset => ({ asset, mixed: uncutCtos.has(asset.id) }))
        .sort((a,b) => collator.compare(a.asset.code,b.asset.code)),
      uncertainCustomers: uncertainCustomers.size, uncertainCtos: uncertainCtos.size,
      validatedFibers, totalFibers: cutIds.size, unresolved: uncertainFrontier.size > 0 || validatedFibers < cutIds.size };
  }

  return { roots, byRoot, trace, assets, fibers, fibersByCable, simulate };
}
