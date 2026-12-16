import { indexCapacity } from './capacityPlanning';
import { freshTopologySnapshot } from './logicalTopologyModel';
import type { Inventory, Port } from './inventory';
import type { HostDetails, Metric, Sample, Status } from './monitoring';
import type { MapState, Snapshot } from './noc';

export type PonScope = { siteId: number | null; oltId: number; ponId: number };
const numeric = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const recent = (at: unknown, now: number, age: number) => finite(at) && at <= now + 60 && now - at < age;
type Capacity = { known: number; occupied: number; total: number; unresolved: number };
type Branch = { onus: Set<number>; ctos: Set<number>; capacity: Capacity };
const newBranch = (): Branch => ({ onus: new Set(), ctos: new Set(), capacity: { known: 0, occupied: 0, total: 0, unresolved: 0 } });

export function indexPonMatrix(inventory: Inventory) {
  const { assets, ports, ponByPort, ctoInventory } = indexCapacity(inventory);
  const olts = inventory.assets.filter(row => row.kind === 'olt').sort((a, b) => numeric.compare(a.code, b.code) || a.id - b.id);
  const byOlt = new Map<number, Port[]>();
  const byPon = new Map<number, Branch>();
  const rootsByOnu = new Map<number, Set<number>>();
  const rootByCto = new Map<number, Set<number>>();
  const ctoCapacity = new Map(inventory.ctos.map(row => [row.id, row]));
  for (const port of ports.values()) {
    const owner = assets.get(port.asset_id);
    if (owner?.kind === 'olt' && port.kind === 'pon' && port.editor_fiber_id == null) {
      const group = byOlt.get(owner.id) ?? [];
      group.push(port); byOlt.set(owner.id, group);
      byPon.set(port.id, newBranch());
    }
    const source = ponByPort.get(port.id);
    if (source == null || port.kind !== 'optical' || port.direction !== 'in') continue;
    if (owner?.kind === 'ont' && port.editor_fiber_id == null) {
      const roots = rootsByOnu.get(owner.id) ?? new Set<number>();
      roots.add(source); rootsByOnu.set(owner.id, roots);
    }
    const mount = owner?.mount_id != null ? assets.get(owner.mount_id) : undefined;
    const box = owner?.kind === 'cto' ? owner : owner?.kind === 'splitter' && mount?.kind === 'cto' ? mount : undefined;
    if (box) {
      const roots = rootByCto.get(box.id) ?? new Set<number>();
      roots.add(source); rootByCto.set(box.id, roots);
    }
  }
  for (const rows of byOlt.values()) rows.sort((a, b) => numeric.compare(a.label, b.label) || a.id - b.id);
  for (const [onu, roots] of rootsByOnu) if (roots.size === 1) byPon.get([...roots][0])?.onus.add(onu);
  for (const [id, roots] of rootByCto) for (const root of roots) {
    const branch = byPon.get(root), cto = assets.get(id), row = ctoCapacity.get(id);
    if (!branch || !cto) continue;
    branch.ctos.add(id);
    if (roots.size !== 1 || !ctoInventory(cto, root).selectedFeed || !row || !Number.isSafeInteger(row.capacity)
        || row.capacity! < 1 || !Number.isSafeInteger(row.occupied) || row.occupied < 0) {
      branch.capacity.unresolved++;
      continue;
    }
    branch.capacity.known++;
    branch.capacity.occupied += row.occupied;
    branch.capacity.total += row.capacity!;
  }
  return { olts, byOlt, byPon };
}

export function ponMatrixSnapshot(snapshot: Snapshot | null, stream: string, now: number) {
  if (!freshTopologySnapshot(snapshot, stream, now) || !snapshot) return null;
  return { ports: new Map(snapshot.ports.map(port => [port.id, port])), assetStates: snapshot.asset_states };
}

export function ponCard(port: Port, branch: Branch | undefined, live: ReturnType<typeof ponMatrixSnapshot>) {
  const observed = live?.ports.get(port.id);
  const state: MapState = observed?.olt_id === port.asset_id && observed.label === port.label
    ? observed.state : 'unavailable';
  const known = branch?.onus.size ?? 0;
  let online = 0, offline = 0;
  for (const id of branch?.onus ?? []) {
    const value = live?.assetStates[id];
    if (value === 'online') online++;
    else if (value === 'offline') offline++;
  }
  // Without current/direct evidence, the whole known cohort is unknown.
  // An OLT/PON alarm is not used to turn an ONU into an offline observation.
  return { state, known, online: online + offline ? online : null, offline: online + offline ? offline : null,
    unknown: known - online - offline, ctos: branch?.ctos.size ?? 0, capacity: branch?.capacity ?? newBranch().capacity };
}

export function monitoredHost(status: Status | null | undefined, oltId: number, now: number): string | null {
  if (status?.sync.mode !== 'live' || status.sync.failure || !recent(status.sync.last_success, now, 180)) return null;
  const assets = status.assets.filter(row => row.asset_id === oltId);
  const host = assets.length === 1 ? assets[0].host_id : null;
  return typeof host === 'string' && host.length <= 100 && host.length > 0 && !host.startsWith('demo:') ? host : null;
}

export function liveHostDetails(details: HostDetails | null, hostId: string | null, oltId: number, now: number) {
  return Boolean(hostId && details?.sync.mode === 'live' && !details.sync.failure && recent(details.sync.last_success, now, 180)
    && details.binding?.asset_id === oltId && details.host.id === hostId && details.host.monitored);
}

export function onuCounters(details: HostDetails | null, hostId: string | null, port: Port, now: number) {
  if (!liveHostDetails(details, hostId, port.asset_id, now) || !details) return { online: null, offline: null };
  const get = (metric: Metric) => {
    const rows = details.telemetry.filter(row => row.metric === metric && row.target === port.label);
    const row: Sample | undefined = rows.length === 1 ? rows[0] : undefined;
    return row?.quality === 'fresh' && recent(row.sample_at, now, 180) && typeof row.value === 'number'
      && Number.isSafeInteger(row.value) && row.value >= 0 ? row.value : null;
  };
  return { online: get('onu_online'), offline: get('onu_offline') };
}

export function mappedPonPower(details: HostDetails | null, hostId: string | null, port: Port, now: number) {
  if (!liveHostDetails(details, hostId, port.asset_id, now) || !details || !port.zabbix_item_key ||
      !['rx_power', 'tx_power'].includes(port.zabbix_metric_role ?? '')) return null;
  // The exact key must be unique, not just the first matching prefix.
  if (details.items.length >= 51) return null;
  const rows = details.items.filter(item => item.key === port.zabbix_item_key);
  const row = rows.length === 1 ? rows[0] : undefined;
  if (!row || !row.active || !row.supported || row.units.trim().toLowerCase() !== 'dbm' ||
      !recent(row.sample_at, now, Math.min(180, port.zabbix_max_age_seconds)) ||
      typeof row.value !== 'string' || !row.value.trim()) return null;
  const dbm = Number(row.value);
  return finite(dbm) && dbm >= -100 && dbm <= 40
    ? { dbm, direction: port.zabbix_metric_role === 'rx_power' ? 'RX' : 'TX', observedAt: row.sample_at! } : null;
}
