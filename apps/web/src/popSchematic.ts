import { cableEndpoint } from './cabling';
import { externalLinks } from './dioTopology';
import { cableFiberLayout } from './cableLayout';
import { inventoryTitles, type Inventory } from './inventory';
import { handleId, type BoxNode, type End, type Side, type spliceDiagram, type Terminal } from './spliceDiagram';

type SheetDiagram = Pick<ReturnType<typeof spliceDiagram>, 'nodes' | 'edges' | 'handles'>;
const indoor = new Set(['olt', 'dio', 'odf', 'router', 'switch', 'server', 'splitter', 'patch_cord', 'optical_module', 'equipment']);

function groupBy<T>(items: readonly T[], keyOf: (item: T) => number) {
  const groups = new Map<number, T[]>();
  for (const item of items) {
    const key = keyOf(item), group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

export function popSchematic(data: Inventory, siteId: number): SheetDiagram {
  const nodes: SheetDiagram['nodes'] = [], edges: SheetDiagram['edges'] = [], handles: SheetDiagram['handles'] = new Map();
  const devices = data.assets.filter(a => a.site_id === siteId && indoor.has(a.kind));
  const local = new Set(devices.map(a => a.id));
  const localPorts = data.ports.filter(p => local.has(p.asset_id) && p.editor_fiber_id == null);
  const localIds = new Set(localPorts.map(p => p.id));
  const byAsset = groupBy(localPorts, p => p.asset_id);
  const byFiberCable = groupBy(data.fibers, f => f.cable_id);
  const catalog = new Map(data.cable_templates.map(template => [template.id, template]));
  const ports = new Map(data.ports.map(p => [p.id, p]));
  const links = externalLinks(data).filter(l => l.kind !== 'split' && (localIds.has(l.upstream_port_id) || localIds.has(l.downstream_port_id)));
  const linked = new Set(links.flatMap(l => [l.upstream_port_id, l.downstream_port_id]));
  const fibers = new Map(data.fibers.map(f => [f.id, f]));
  const byCable = new Map<number, typeof links>();
  for (const link of links) {
    const cableId = link.fiber_id == null ? undefined : fibers.get(link.fiber_id)?.cable_id;
    if (cableId !== undefined) {
      const matches = byCable.get(cableId) ?? [];
      matches.push(link);
      byCable.set(cableId, matches);
    }
  }

  // A direct weld in a DIO's tray has virtual ends, not adapter positions.
  // Project the two saved fiber spans onto the sheet without inventing ports.
  const allLinks = new Map(data.links.map(link => [link.id, link]));
  const localPanels = new Set(devices.filter(a => a.kind === 'dio' || a.kind === 'odf').map(a => a.id));
  const trayFusions = data.links.flatMap(link => {
    if (link.kind !== 'patch' || link.splice_in_edge_id == null || link.splice_out_edge_id == null) return [];
    const up = ports.get(link.upstream_port_id), down = ports.get(link.downstream_port_id);
    if (!up || !down || up.asset_id !== down.asset_id || !localPanels.has(up.asset_id) ||
        up.editor_fiber_id == null || down.editor_fiber_id == null) return [];
    const incoming = allLinks.get(link.splice_in_edge_id), outgoing = allLinks.get(link.splice_out_edge_id);
    if (incoming?.kind !== 'fiber' || outgoing?.kind !== 'fiber' ||
        incoming.fiber_id !== up.editor_fiber_id || outgoing.fiber_id !== down.editor_fiber_id ||
        incoming.downstream_port_id !== up.id || outgoing.upstream_port_id !== down.id) return [];
    return [{ link, incoming, outgoing, a: up.editor_fiber_id, z: down.editor_fiber_id }];
  });
  for (const { incoming, outgoing, a, z } of trayFusions) {
    for (const [span, id] of [[incoming, a], [outgoing, z]] as const) {
      const cableId = fibers.get(id)?.cable_id;
      if (cableId != null) {
        const matches = byCable.get(cableId) ?? [];
        if (!matches.some(link => link.id === span.id)) matches.push(span);
        byCable.set(cableId, matches);
      }
    }
  }

  function node(id: string, data: BoxNode['data']) {
    nodes.push({ id, type: 'optical', position: { x: 0, y: 0 }, data });
    for (const group of data.groups) for (const terminal of group.terminals) for (const side of terminal.sides) {
      handles.set(handleId(terminal.end, side), { nodeId: id, terminal });
    }
  }
  const portEnd = (port_id: number): End => ({ kind: 'port', port_id });
  // Use different lookup keys for the two ends of a real fiber, even if both land in this POP.
  const cableEnd = (fiber_id: number, end: 'A' | 'Z'): End => ({ kind: 'fiber', fiber_id, sheetEnd: end });
  for (const asset of devices) {
    const terminals = (byAsset.get(asset.id) ?? []).filter(p => p.kind !== 'ethernet' || linked.has(p.id))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { numeric: true }))
      .map<Terminal>(p => ({
        end: portEnd(p.id), label: ['dio','odf'].includes(asset.kind) ? `${p.direction === 'in' ? 'Frente' : 'Traseira'} · ${p.label}` : p.label, direction: p.direction,
        sides: p.direction === 'in' ? ['target'] : p.direction === 'out' ? ['source'] : ['source', 'target'],
        note: p.notes,
        status: linked.has(p.id) ? 'occupied' : undefined,
      }));
    if (!terminals.length && !['olt', 'dio', 'odf', 'router'].includes(asset.kind)) continue;
    node(`a:${asset.id}`, { category: 'component', label: asset.code, asset, profile: asset.splitter_profile ?? undefined,
      detail: [inventoryTitles[asset.kind], asset.name !== asset.code ? asset.name : '', asset.vendor, asset.model].filter(Boolean).join(' · '),
      groups: [{ terminals }] });
  }
  for (const cable of data.cables) {
    const related = byCable.get(cable.id) ?? [];
    const isLocalEnd = (end: 'A' | 'Z') => end === 'A'
      ? cable.origin_site_id === siteId || local.has(cable.origin_asset_id ?? 0)
      : cable.destination_site_id === siteId || local.has(cable.destination_asset_id ?? 0);
    for (const end of ['A', 'Z'] as const) {
      const matches = related.filter(l => {
        const port = ports.get(end === 'A' ? l.upstream_port_id : l.downstream_port_id);
        return port != null && local.has(port.asset_id);
      });
      if (!isLocalEnd(end) && !matches.length) continue;
      const used = new Set(matches.map(l => l.fiber_id));
      const side: Side = end === 'A' ? 'target' : 'source';
      const template = cable.template_id == null ? undefined : catalog.get(cable.template_id);
      const layout = cableFiberLayout(cable, template, byFiberCable.get(cable.id) ?? []);
      node(`c:${cable.id}:${end}`, { category: 'cable', label: cable.code, cableId: cable.id, cableSides: [side],
        detail: [`Ponta ${end}`, cable.name].filter(Boolean).join(' · '),
        groups: [...layout].map(([tube, value]) => ({ title: tube ? `Tubo ${tube}` : 'Fibras', mark: value.mark,
          terminals: value.fibers.map<Terminal>(f => ({
            end: cableEnd(f.id, end), label: `FO ${f.strand}${f.mark ? ` · ${f.mark}` : ''}`, sides: [side],
            color: f.color, tracer: f.tracer, mark: f.mark,
            status: f.inventory_state === 'maintenance' ? 'maintenance' : f.inventory_state === 'reserved' ? 'reserved' :
              used.has(f.id) ? 'occupied' : 'free',
          })),
        })),
      });
    }
  }
  function edge(id: string, from: End, to: End, label: string, note?: string) {
    const sourceHandle = handleId(from, 'source'), targetHandle = handleId(to, 'target');
    const a = handles.get(sourceHandle), z = handles.get(targetHandle);
    if (a && z) edges.push({ id, source: a.nodeId, target: z.nodeId, sourceHandle, targetHandle,
      data: { pending: false, label, note } });
  }
  for (const link of links) {
    const { id, upstream_port_id: up, downstream_port_id: down, fiber_id: f } = link;
    if (link.kind === 'fiber' && f !== null) {
      if (localIds.has(up)) edge(`edge:${id}:out`, portEnd(up), cableEnd(f, 'A'), 'Terminação de fibra', link.notes);
      if (localIds.has(down)) edge(`edge:${id}:in`, cableEnd(f, 'Z'), portEnd(down), 'Terminação de fibra', link.notes);
    } else if (localIds.has(up) && localIds.has(down)) {
      const a = ports.get(up), z = ports.get(down);
      const ethernet = a && z && cableEndpoint(a).medium === 'ethernet' && cableEndpoint(z).medium === 'ethernet';
      const label = ethernet ? 'Cabo Ethernet' : link.splice_in_edge_id != null && link.splice_out_edge_id != null ? 'Fusão' :
        [up, down].some(p => ports.get(p)?.kind === 'pon') ? 'Jumper PON' : 'Emenda ou jumper';
      edge(`edge:${id}`, portEnd(up), portEnd(down), label, [link.cord_model_name, link.notes].filter(Boolean).join(' · '));
    }
  }

  for (const { link, a, z } of trayFusions) {
    edge(`edge:${link.id}`, cableEnd(a, 'Z'), cableEnd(z, 'A'), 'Fusão', link.notes);
  }
  return { nodes, edges, handles };
}
