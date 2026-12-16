import type { Inventory, AssetKind } from './inventory';
import type { Backbone, Snapshot } from './noc';
import type { NetworkTarget } from './networkInspectorModel';

export const topologyPageSize = 48;
export const topologyEdgeLimit = 144;
const compare = new Intl.Collator('pt-BR', { numeric: true });
const assetKinds = new Set<AssetKind>(['router', 'switch', 'olt', 'odf', 'dio', 'splice', 'cto', 'splitter', 'server', 'equipment']);
export type TopologyState = 'online' | 'offline' | 'affected' | 'high' | 'stale' | 'unavailable';
type Node = { key: string; id: number; label: string; name: string; kind: AssetKind | 'site'; site: number | null; search: string };
type Kind = 'backbone' | 'cable' | 'ports' | 'fiber';
type Connection = { id: number; from: string; to: string; strands?: number; ports: [number, number] };
export type TopologyEdge = {
  key: string; id: number; from: string; to: string; kind: Kind; label: string;
  target?: NetworkTarget; connections: Connection[];
};
export type TopologyNode = Node;

export type TopologyBackbone = Pick<Backbone, 'id' | 'code' | 'site_a' | 'site_z'>;

export function topologyData(inventory: Inventory, backbone: readonly TopologyBackbone[]) {
  const nodes = new Map<string, Node>();
  const bySite = new Map<number, Node[]>();
  const add = (kind: Node['kind'], id: number, label: string, name: string, site: number | null, alias = '') => {
    const key = `${kind === 'site' ? 'site' : 'asset'}:${id}`;
    const node = { key, id, label, name, kind, site, search: `${label} ${name} ${alias}`.toLocaleLowerCase('pt-BR') };
    nodes.set(key, node);
    if (kind !== 'site' && site != null) {
      const rows = bySite.get(site);
      if (rows) rows.push(node);
      else bySite.set(site, [node]);
    }
  };
  for (const site of inventory.sites) add('site', site.id, site.code, site.name, site.id, site.city ?? '');
  for (const asset of inventory.assets) if (assetKinds.has(asset.kind)) {
    add(asset.kind, asset.id, asset.code, asset.name, asset.site_id, [asset.vendor, asset.model].filter(Boolean).join(' '));
  }

  const edges = new Map<string, TopologyEdge>();
  const adjacency = new Map<string, TopologyEdge[]>();
  const index = (key: string, edge: TopologyEdge) => {
    const bucket = adjacency.get(key);
    if (bucket) bucket.push(edge);
    else adjacency.set(key, [edge]);
  };
  const link = (edge: Omit<TopologyEdge, 'connections'>, connection?: Connection) => {
    if (edge.from === edge.to || !nodes.has(edge.from) || !nodes.has(edge.to)) return;
    const present = edges.get(edge.key);
    if (present) { if (connection) present.connections.push(connection); return; }
    const initialized = { ...edge, connections: connection ? [connection] : [] };
    edges.set(edge.key, initialized);
    index(edge.from, initialized); index(edge.to, initialized);
  };

  const knownBackbone = new Set(inventory.backbone.map(row => row.id));
  for (const row of backbone) if (knownBackbone.has(row.id) && row.site_a != null && row.site_z != null) {
    link({ key: `backbone:${row.id}`, id: row.id, from: `site:${row.site_a}`, to: `site:${row.site_z}`, kind: 'backbone', label: row.code });
  }
  const cables = new Map(inventory.cables.map(row => [row.id, row]));
  const fibers = new Map(inventory.fibers.map(row => [row.id, row]));
  const ports = new Map(inventory.ports.map(row => [row.id, row]));
  const declaredEnd = (asset: number | null | undefined, site: number | null | undefined) =>
    asset != null ? `asset:${asset}` : site != null ? `site:${site}` : null;
  for (const cable of inventory.cables) {
    const from = declaredEnd(cable.origin_asset_id, cable.origin_site_id);
    const to = declaredEnd(cable.destination_asset_id, cable.destination_site_id);
    if (from && to) link({ key: `cable:${cable.id}`, id: cable.id, from, to, kind: 'cable', label: cable.code, target: { kind: 'cable', id: cable.id } });
  }
  for (const record of inventory.links) {
    const a = ports.get(record.upstream_port_id), z = ports.get(record.downstream_port_id);
    const fiber = record.fiber_id != null ? fibers.get(record.fiber_id) : undefined;
    const cable = fiber ? cables.get(fiber.cable_id) : undefined;
    if (!a || !z || (record.kind === 'fiber' && !cable)) continue;
    const from = `asset:${a.asset_id}`, to = `asset:${z.asset_id}`;
    const key = [from, to].sort().join('>');
    link({
      key: cable ? `fiber:${cable.id}:${key}` : `ports:${key}`,
      id: cable?.id ?? record.id, from, to, kind: cable ? 'fiber' : 'ports',
      label: cable?.code ?? 'Ligação de portas', target: cable ? { kind: 'cable', id: cable.id } : undefined,
    }, { id: record.id, from: `${nodes.get(from)?.label ?? ''} · ${a.label}`, to: `${nodes.get(to)?.label ?? ''} · ${z.label}`, strands: fiber?.strand, ports: [a.id, z.id] });
  }
  const ordered = (a: Node, b: Node) => compare.compare(a.label, b.label) || a.id - b.id;
  const sites = [...nodes.values()].filter(row => row.kind === 'site').sort(ordered);
  const backboneCount = [...edges.values()].filter(row => row.kind === 'backbone').length;
  const portsByAsset = new Map<number, Inventory['ports']>();
  for (const port of inventory.ports) {
    if (!nodes.has(`asset:${port.asset_id}`)) continue;
    const found = portsByAsset.get(port.asset_id);
    if (found) found.push(port);
    else portsByAsset.set(port.asset_id, [port]);
  }
  function scope(site: number | null) {
    if (site == null) return sites;
    const root = nodes.get(`site:${site}`);
    if (!root) return [];
    const seeds = [root, ...(bySite.get(site) ?? [])];
    const scoped = new Map(seeds.map(row => [row.key, row]));
    // Show documented field branches reached from this POP, not the entire
    // neighboring POP. This is an inventory scope, not an optical trace.
    for (let i = 0; i < seeds.length; i++) {
      const row = seeds[i];
      for (const edge of adjacency.get(row.key) ?? []) {
        if (edge.kind === 'backbone') continue;
        const next = nodes.get(edge.from === row.key ? edge.to : edge.from)!;
        if (scoped.has(next.key)) continue;
        scoped.set(next.key, next);
        if (next.site == null || next.site === site) seeds.push(next);
      }
    }
    return [...scoped.values()].sort(ordered);
  }
  return { nodes, sites, edges, adjacency, portsByAsset, scope, backboneCount };
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
export function freshTopologySnapshot(snapshot: Snapshot | null, stream: string, now: number): boolean {
  const last = snapshot?.zabbix?.last_success;
  const generated = snapshot?.generated_at;
  return stream === 'live' && snapshot?.zabbix?.mode === 'live' && snapshot.zabbix.state === 'fresh'
    && finite(last) && last <= now + 60 && last + 180 > now
    && finite(generated) && generated <= now + 60 && generated + 30 > now;
}
export function topologyTraffic(link: Backbone | undefined, now: number) {
  if (!link || !link.mapping || !['online', 'high'].includes(link.state)
      || !finite(link.rx_bps) || link.rx_bps < 0 || !finite(link.tx_bps) || link.tx_bps < 0
      || !finite(link.capacity_bps) || link.capacity_bps <= 0
      || !finite(link.traffic_expires_at) || link.traffic_expires_at <= now) return null;
  return { rx: link.rx_bps, tx: link.tx_bps, load: Math.max(link.rx_bps, link.tx_bps) / link.capacity_bps };
}
export function topologyState(value: unknown): TopologyState {
  return value === 'online' || value === 'offline' || value === 'affected' || value === 'high' || value === 'stale'
    ? value : 'unavailable';
}

const rowKind: Partial<Record<Node['kind'], number>> = {
  site: 0, switch: 1, router: 1, server: 1, equipment: 1, olt: 2, dio: 3, odf: 3, splice: 4, splitter: 4, cto: 5,
};
export const topologyNodeWidth = 172;
export const topologyNodeHeight = 71;
export function topologyLayout(rows: Node[], overview: boolean) {
  const coords = new Map<string, { x: number; y: number }>();
  const spacingX = 208, spacingY = 118, offset = 24;
  const counts = new Array(6).fill(0) as number[];
  const compactColumns = 5;
  for (const [index, row] of rows.entries()) {
    const column = overview ? index % compactColumns : (rowKind[row.kind] ?? 1);
    const slot = overview ? Math.floor(index / compactColumns) : counts[column]++;
    coords.set(row.key, { x: offset + spacingX * column, y: offset + spacingY * slot });
  }
  const columns = overview ? Math.min(rows.length, compactColumns) : Math.max(1, ...rows.map(row => (rowKind[row.kind] ?? 1) + 1));
  const slots = overview ? Math.ceil(rows.length / compactColumns) : Math.max(1, ...counts);
  return { coords, width: Math.max(1, columns) * spacingX, height: Math.max(1, slots) * spacingY };
}
