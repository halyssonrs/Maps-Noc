import { externalLinks } from './dioTopology';
import type { Inventory, Port, RackPlacement } from './inventory';

export type RackFace = 'front' | 'rear';
export const rackFaceLabel = (face: RackFace) => face === 'front' ? 'Frente' : 'Traseira';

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
      const medium = link.cord_model_name || (link.kind === 'fiber'
        ? cable && fiber ? `${cable.code} · fibra ${fiber.strand}` : 'Fibra cadastrada'
        : ports.get(portId)?.kind === 'ethernet' ? 'Cabo Ethernet cadastrado' : 'Jumper cadastrado');
      return { id: link.id, peer, device, face, medium: rx ? `${medium} · RX ${rx.label}` : medium };
    });
  }
  return { byAsset, linksFor };
}
