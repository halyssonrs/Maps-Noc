import type { Inventory } from './inventory';

export type InventoryScope = { site: string; olt: string; pon: string };
export const wholeInventory: InventoryScope = { site: '', olt: '', pon: '' };

export function inventoryScopeOptions(data: Inventory, scope: InventoryScope) {
  const olts = data.assets.filter(asset => asset.kind === 'olt' && (!scope.site || String(asset.site_id) === scope.site));
  const ids = new Set(olts.filter(asset => !scope.olt || String(asset.id) === scope.olt).map(asset => asset.id));
  return { olts, ports: data.ports.filter(port => port.kind === 'pon' && ids.has(port.asset_id)) };
}

export function scopeInventory(data: Inventory, scope: InventoryScope): Inventory {
  if (!Object.values(scope).some(Boolean)) return data;
  const { olts, ports } = inventoryScopeOptions(data, scope);
  const selectedPorts = ports.filter(port => !scope.pon || String(port.id) === scope.pon);
  const oltIds = new Set(selectedPorts.map(port => port.asset_id));
  if (!scope.pon) for (const olt of olts) {
    if (!scope.olt || scope.olt === String(olt.id)) oltIds.add(olt.id);
  }
  const assetIndex = new Map(data.assets.map(asset => [asset.id, asset]));
  const sites = new Set(data.sites.filter(site => scope.site === String(site.id)).map(site => site.id));
  for (const id of oltIds) {
    const site = assetIndex.get(id)?.site_id;
    if (site != null) sites.add(site);
  }
  const outgoing = new Map<number, Inventory['links']>();
  for (const edge of data.links) {
    const edges = outgoing.get(edge.upstream_port_id);
    if (edges) edges.push(edge);
    else outgoing.set(edge.upstream_port_id, [edge]);
  }
  const fiberIndex = new Map(data.fibers.map(fiber => [fiber.id, fiber.cable_id]));
  const queue = selectedPorts.map(port => port.id);
  const reached = new Set<number>();
  const cableIds = new Set<number>();
  for (let i = 0; i < queue.length; i++) {
    const port = queue[i];
    if (reached.has(port)) continue;
    reached.add(port);
    for (const edge of outgoing.get(port) ?? []) {
      queue.push(edge.downstream_port_id);
      const cable = edge.fiber_id == null ? undefined : fiberIndex.get(edge.fiber_id);
      if (cable !== undefined) cableIds.add(cable);
    }
  }
  const assets = new Set(oltIds);
  for (const port of data.ports) if (reached.has(port.id)) assets.add(port.asset_id);
  if (scope.site && !scope.olt && !scope.pon) {
    for (const asset of data.assets) if (String(asset.site_id) === scope.site) assets.add(asset.id);
  }
  for (const id of assets) {
    const mount = assetIndex.get(id)?.mount_id;
    if (mount != null) assets.add(mount);
  }
  const customers = new Set(data.services.filter(service => service.active && reached.has(service.ont_port_id))
    .map(service => service.customer_id));
  return { ...data, sites: data.sites.filter(site => sites.has(site.id)), assets: data.assets.filter(asset => assets.has(asset.id)),
    cables: data.cables.filter(cable => cableIds.has(cable.id)), customers: data.customers.filter(customer => customers.has(customer.id)),
    backbone: [] };
}
