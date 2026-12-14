import type { Asset, CableRecord, Fiber, Inventory, InventoryLink, Port } from './inventory';

const passive = new Set(['cto', 'splitter', 'dio', 'odf', 'splice']);
type FiberUse = 'free' | 'occupied' | 'reserved' | 'maintenance' | 'unknown';

function append<T>(index: Map<number, T[]>, id: number, value: T) {
  const values = index.get(id);
  if (values) values.push(value);
  else index.set(id, [value]);
}

export function indexCapacity(data: Inventory) {
  const assets = new Map(data.assets.map(asset => [asset.id, asset]));
  const ports = new Map(data.ports.filter(port => assets.has(port.asset_id)).map(port => [port.id, port]));
  const cables = new Map(data.cables.map(cable => [cable.id, cable]));
  const ctoCapacity = new Map(data.ctos.map(row => [row.id, row]));
  const fibers = new Map(data.fibers.filter(fiber => cables.has(fiber.cable_id)).map(fiber => [fiber.id, fiber]));
  const portsByAsset = new Map<number, Port[]>();
  const fibersByCable = new Map<number, Fiber[]>();
  const splittersByCto = new Map<number, Asset[]>();
  const incoming = new Map<number, InventoryLink[]>();
  const outgoing = new Map<number, InventoryLink[]>();
  const usedFiberIds = new Set<number>();
  for (const port of ports.values()) append(portsByAsset, port.asset_id, port);
  for (const fiber of fibers.values()) append(fibersByCable, fiber.cable_id, fiber);
  for (const asset of assets.values()) {
    if (asset.kind === 'splitter' && asset.mount_id != null && assets.get(asset.mount_id)?.kind === 'cto') {
      append(splittersByCto, asset.mount_id, asset);
    }
  }
  // Count every documented binding before proving that it forms a usable path.
  for (const edge of data.links) {
    if (edge.fiber_id != null) usedFiberIds.add(edge.fiber_id);
    append(incoming, edge.downstream_port_id, edge);
    append(outgoing, edge.upstream_port_id, edge);
  }
  function fiberUse(fiber: Fiber): FiberUse {
    if (fiber.inventory_state === 'maintenance' || fiber.status === 'maintenance') return 'maintenance';
    if (fiber.inventory_state === 'reserved' || fiber.status === 'reserved') return 'reserved';
    if (usedFiberIds.has(fiber.id) || fiber.status === 'occupied') return 'occupied';
    return fiber.inventory_state === 'free' || fiber.status === 'free' ? 'free' : 'unknown';
  }
  const backbonePorts = new Set((data.backbone_ports ?? []).map(row => row.id));
  const serviceBound = new Set(data.services.map(service => service.ont_port_id));
  const ponByPort = new Map<number, number>();
  const cablesByPon = new Map<number, Set<number>>();
  const queue: number[] = [];
  for (const p of ports.values()) {
    if (assets.get(p.asset_id)?.kind === 'olt' && p.kind === 'pon' && p.direction === 'out' &&
        p.editor_fiber_id == null && !incoming.has(p.id)) {
      ponByPort.set(p.id, p.id);
      queue.push(p.id);
    }
  }
  // A port with competing inputs or an archived/missing edge endpoint cannot
  // be reached through a certified single path. Cycles do not get traversed.
  for (let i = 0; i < queue.length; i++) {
    const p = ports.get(queue[i])!;
    const owner = assets.get(p.asset_id)!;
    const root = ponByPort.get(p.id)!;
    if (p.id !== root && !passive.has(owner.kind)) continue;
    const next = (outgoing.get(p.id) ?? []).filter(edge => ports.get(edge.downstream_port_id)?.kind !== 'ethernet');
    if (next.length > 1 && !(owner.kind === 'splitter' && next.every(edge => edge.kind === 'split'))) continue;
    for (const edge of next) {
      const target = ports.get(edge.downstream_port_id);
      if (!target || target.kind !== 'optical' || incoming.get(target.id)?.length !== 1 || ponByPort.has(target.id)
          || assets.get(target.asset_id)?.kind === 'olt') continue;
      const fiber = edge.fiber_id == null ? undefined : fibers.get(edge.fiber_id);
      if (edge.kind === 'fiber') {
        if (!fiber || fiberUse(fiber) !== 'occupied') continue;
        const used = cablesByPon.get(root) ?? new Set<number>();
        used.add(fiber.cable_id);
        cablesByPon.set(root, used);
      } else if (edge.fiber_id != null) continue;
      ponByPort.set(target.id, root);
      queue.push(target.id);
    }
  }

  const activeClientsByPon = new Map<number, Set<number>>();
  for (const service of data.services) {
    const port = ports.get(service.ont_port_id);
    const root = ponByPort.get(service.ont_port_id);
    if (!service.active || root == null || port?.direction !== 'in' || assets.get(port.asset_id)?.kind !== 'ont') continue;
    const clients = activeClientsByPon.get(root) ?? new Set<number>();
    clients.add(service.customer_id);
    activeClientsByPon.set(root, clients);
  }

  function hasCableAtSite(cable: CableRecord, siteId: number) {
    return cable.origin_site_id === siteId || cable.destination_site_id === siteId ||
      (cable.origin_asset_id != null && assets.get(cable.origin_asset_id)?.site_id === siteId) ||
      (cable.destination_asset_id != null && assets.get(cable.destination_asset_id)?.site_id === siteId);
  }

  function ctoInventory(cto: Asset, selectedPon: number | null) {
    const memberIds = new Set([cto.id, ...(splittersByCto.get(cto.id) ?? []).map(a => a.id)]);
    const memberPorts = [...memberIds].flatMap(id => portsByAsset.get(id) ?? []);
    const inletPorts = memberPorts.filter(p => p.editor_fiber_id == null && p.kind === 'optical' && p.direction === 'in');
    const roots = new Set(inletPorts.flatMap(p => ponByPort.has(p.id) ? [ponByPort.get(p.id)!] : []));
    const selectedFeed = selectedPon !== null && roots.size === 1 && roots.has(selectedPon)
      && !inletPorts.some(p => incoming.has(p.id) && !ponByPort.has(p.id));
    const outputPorts = memberPorts.filter(p => p.editor_fiber_id == null && p.kind === 'optical' && p.direction === 'out');
    const externalOccupied = outputPorts.filter(p => (outgoing.get(p.id) ?? []).some(edge => {
      const destination = ports.get(edge.downstream_port_id);
      return !destination || !memberIds.has(destination.asset_id);
    })).length;
    const usable = selectedFeed ? outputPorts.filter(p => ponByPort.get(p.id) === selectedPon &&
      !outgoing.has(p.id) && !serviceBound.has(p.id)) : [];
    const capacity = ctoCapacity.get(cto.id);
    // De-duplicate physical inventory by port ID; don't infer unregistered
    // splitter or rack positions from the declared nameplate capacity.
    // CTO snapshot counts are an additional conservative upper bound.
    const declared = cto.cto_capacity ?? capacity?.capacity;
    const slots = !selectedFeed || declared == null ? null :
      Math.max(0, Math.min(usable.length, declared - Math.max(externalOccupied, capacity?.occupied ?? 0)));
    return { roots, selectedFeed, externalOccupied, usable, declared, slots };
  }

  function isUnlinkedPort(p: Port) {
    if (p.editor_fiber_id != null || serviceBound.has(p.id) || backbonePorts.has(p.id)) return false;
    const owner = assets.get(p.asset_id);
    const associated = [...(incoming.get(p.id) ?? []), ...(outgoing.get(p.id) ?? [])];
    return associated.every(edge => edge.fiber_id == null && edge.cord_template_id == null &&
      (owner?.kind === 'dio' || owner?.kind === 'odf' || owner?.kind === 'splitter' || owner?.kind === 'cto') &&
      ports.get(edge.upstream_port_id)?.asset_id === p.asset_id &&
      ports.get(edge.downstream_port_id)?.asset_id === p.asset_id &&
      ports.get(edge.upstream_port_id)?.editor_fiber_id == null &&
      ports.get(edge.downstream_port_id)?.editor_fiber_id == null);
  }

  return { assets, ports, portsByAsset, fibersByCable, incoming, outgoing, serviceBound, isUnlinkedPort,
    fiberUse, ponByPort, cablesByPon, activeClientsByPon, hasCableAtSite, ctoInventory };
}
