import { cableEndpoint } from './cabling';
import { externalLinks } from './dioTopology';
import type { RackCableEndsData } from './RackCableEnds';
import type { Inventory, InventoryLink, Port, RackPlacement } from './inventory';

export type RackFace = 'front' | 'rear';
export const rackFaceLabel = (face: RackFace) => face === 'front' ? 'Frente' : 'Traseira';

export function describeRackCable(
  link: InventoryLink,
  ports: ReadonlyMap<number,Port>,
  assets: ReadonlyMap<number,Inventory['assets'][number]>,
): RackCableEndsData {
  const end = (id: number) => {
    const port = ports.get(id);
    return { port, device: port && assets.get(port.asset_id) };
  };
  const first = end(link.upstream_port_id), last = end(link.downstream_port_id);
  const rx = link.secondary_dio_port_id == null ? undefined : end(link.secondary_dio_port_id);
  const atFirst = rx?.port?.asset_id === first.port?.asset_id;
  const tx = atFirst ? first : last, active = atFirst ? last : first;
  const duplex = rx?.port && tx.port && active.port && rx.port.id !== tx.port.id &&
    rx.port.id !== active.port.id && rx.port.asset_id === tx.port.asset_id &&
    active.port.asset_id !== tx.port.asset_id && ['dio','odf'].includes(tx.device?.kind ?? '') &&
    rx.port.editor_fiber_id == null && tx.port.editor_fiber_id == null
    ? { active, tx, rx } : undefined;
  return { first, last, duplex };
}

export function rackInspection(data: Inventory, placements: RackPlacement[]) {
  const assets = new Map(data.assets.map(asset => [asset.id, asset]));
  const ports = new Map(data.ports.map(port => [port.id, port]));
  const fibers = new Map(data.fibers.map(fiber => [fiber.id, fiber]));
  const cables = new Map(data.cables.map(cable => [cable.id, cable]));
  const faces = new Map(placements.flatMap(p => p.face && p.unit != null ? [[p.asset_id, p.face] as const] : []));
  const byAsset = new Map<number, Port[]>();
  for (const port of data.ports) {
    if (!faces.has(port.asset_id) || port.editor_fiber_id != null) continue;
    const rows = byAsset.get(port.asset_id) ?? [];
    rows.push(port);
    byAsset.set(port.asset_id, rows);
  }
  for (const rows of byAsset.values()) rows.sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { numeric: true }));
  const byPort = new Map<number, ReturnType<typeof externalLinks>>();
  for (const link of externalLinks(data)) {
    if (link.kind === 'split' || link.upstream_port_id === link.downstream_port_id) continue;
    for (const id of [link.upstream_port_id, link.downstream_port_id, link.secondary_dio_port_id ?? -1]) {
      const port = ports.get(id);
      if (!port || port.editor_fiber_id != null || !faces.has(port.asset_id)) continue;
      const rows = byPort.get(id) ?? [];
      rows.push(link);
      byPort.set(id, rows);
    }
  }
  function linksFor(portId: number) {
    return (byPort.get(portId) ?? []).map(link => {
      const rx = link.secondary_dio_port_id == null ? undefined : ports.get(link.secondary_dio_port_id);
      const upstreamIsPanel = rx?.asset_id === ports.get(link.upstream_port_id)?.asset_id;
      const otherId = rx?.id === portId ? (upstreamIsPanel ? link.downstream_port_id : link.upstream_port_id)
        : link.upstream_port_id === portId ? link.downstream_port_id : link.upstream_port_id;
      const peer = ports.get(otherId);
      const device = peer && assets.get(peer.asset_id);
      const face = peer && peer.editor_fiber_id == null && device ? faces.get(device.id) ?? null : null;
      const fiber = link.fiber_id == null ? undefined : fibers.get(link.fiber_id);
      const cable = fiber && cables.get(fiber.cable_id);
      const from = ports.get(portId);
      const medium = link.cord_model_name || (link.kind === 'fiber'
        ? cable && fiber ? `${cable.code} · fibra ${fiber.strand}` : 'Fibra cadastrada'
        : from && cableEndpoint(from).medium === 'ethernet' ? 'Cabo Ethernet cadastrado' : 'Jumper cadastrado');
      const tx = ports.get(upstreamIsPanel ? link.upstream_port_id : link.downstream_port_id);
      const endpointIds = [link.upstream_port_id, link.downstream_port_id];
      // Show and highlight both duplex positions only when they belong to the
      // same destination panel; never turn malformed data into a drawn branch.
      const duplex = rx && tx && rx.id !== tx.id && rx.asset_id === tx.asset_id
        && rx.editor_fiber_id == null && tx.editor_fiber_id == null
        && rx.id !== link.upstream_port_id && rx.id !== link.downstream_port_id
        ? { tx, rx } : undefined;
      if (duplex) endpointIds.push(duplex.rx.id);
      return { id: link.id, peer, device, face, endpointIds, duplex, medium, ends: describeRackCable(link, ports, assets) };
    });
  }
  return { byAsset, linksFor };
}
