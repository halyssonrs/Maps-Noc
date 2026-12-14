import { useEffect, useState } from 'react';
import type { WindowRecord } from './MaintenancePanel';
import type { EquipmentState } from './monitoring';

export type MapState = EquipmentState | 'affected' | 'high';
export type Filters = { city: string; site: string; olt: string; pon: string };
export const noFilters: Filters = { city: '', site: '', olt: '', pon: '' };

export type Mapping = { host_id: string; rx_key: string; tx_key: string; unit: string; max_age_seconds: number };
export type Backbone = {
  id: number; code: string; capacity_bps: number; site_a: number | null; site_z: number | null;
  rx_bps: number | null; tx_bps: number | null; state: MapState; mapping: Mapping | null;
  traffic_expires_at?: number | null;
};

export type Hypothesis = {
  id: string; title: string; kind: string; confidence: 'high' | 'medium' | 'low'; at: number;
  asset_id: number | null; pon_id: number | null; link_id: number | null; related_pon_ids?: number[];
  evidence: { source: string; at: number; detail: string }[];
};

export type PonImpact = {
  active: boolean; kind: 'pon_down' | 'pon_partial' | null; at: number;
  radius_available: boolean; location_source?: 'radius' | 'inventory'; location_quality?: 'ok' | 'unavailable'; total: number; offline: number; online: number; unknown: number;
  ctos: { id: number; status: 'affected' | 'mixed' | 'potential'; offline: number; online: number;
    unknown: number; located: number; max_distance_m: number | null }[];
};
export type Localization = {
  olt_id: number; pon_id: number;
  outcome: 'no_event' | 'insufficient_data' | 'isolated' | 'upstream_or_power' | 'no_common_segment' | 'ambiguous' | 'candidate';
  confidence: 'none' | 'low' | 'medium';
  candidates: { cable_id: number; scope: 'cable' | 'fiber'; fiber_ids: number[] }[];
  affected_onu_ids: number[]; affected_cto_ids: number[]; comparison_onu_count: number; comparison_onu_ids?: number[]; comparison_cto_ids?: number[]; onu_cto_pairs?: [number, number][];
  evidence: { source: string; kind: string; observed_at: number; count: number }[];
  impact?: PonImpact;
};

export type RecordedIncident = {
  id: number; olt_id: number; pon_id: number; opened_at: number; resolved_at: number | null;
  mode: 'demo' | 'live'; affected_onus: number; olt: string; pon: string; ctos: string[];
  confidence: 'none' | 'low' | 'medium';
  site_id?: number; site_code?: string; city?: string; cto_labels?: Record<number, string>; historical_ctos?: string[]; historical_cables?: string[];
  impact?: PonImpact; recovery_impact?: PonImpact; area?: string;
  candidates: (Localization['candidates'][number] & { code: string })[];
  maintenance_windows?: number[]; maintenance_muted?: number[];
  telegram: { opening: string | null; recovery: string | null };
};

export interface Snapshot {
  maintenance?: WindowRecord[];
  maintenance_at?: number;
  incidents?: RecordedIncident[];
  localization?: { mode: 'live' | 'demo' | 'mixed' | 'disabled'; quality: 'ok' | 'mixed' | 'disabled' | 'unavailable';
    results: Localization[]; unmapped_service_count: number };
  diagnoses?: Hypothesis[];
  diagnostic_rules_valid?: boolean;
  type: 'snapshot';
  generated_at: number;
  sites: { id: number; code: string; name: string; city: string | null }[];
  olts: { id: number; code: string; site_id: number | null; state: EquipmentState }[];
  ports: { id: number; olt_id: number; label: string; state: MapState }[];
  onus: { id: number; pon_ids: number[]; affected: boolean }[];
  ctos: { id: number; code: string; onus: number[] }[];
  asset_states: Record<number, MapState>;
  asset_sites: Record<number, number>;
  scope_assets: Record<number, number[]>;
  scope_cables: Record<number, number[]>;
  zabbix: { last_success: number | null; mode?: 'live' | 'demo' | null; state: 'fresh' | 'stale' | 'unavailable' };
  radius: 'ok' | 'disabled' | 'unavailable';
  alarms: { id: string; name: string; asset_id: number | null; host_name: string; severity: number; opened_at: number; acknowledged: boolean }[];
  backbone: Backbone[];
  sessions: { customer_id: number; pon_id: number | null; state: EquipmentState }[];
}

export function useNocStream(active: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [state, setState] = useState<'connecting' | 'live' | 'unavailable'>('connecting');
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let socket: WebSocket;
    let retry = 0;
    let reconnect = 0;
    let deadline = 0;
    function connect() {
      if (disposed) return;
      const url = new URL('/api/v1/noc/stream', window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(url);
      const disconnectIfIdle = () => {
        window.clearTimeout(deadline);
        deadline = window.setTimeout(() => socket.close(), 45_000);
      };
      disconnectIfIdle();
      socket.onmessage = event => {
        if (disposed) return;
        disconnectIfIdle();
        try {
          const frame = JSON.parse(event.data);
          if (frame.type === 'snapshot') {
            setSnapshot(frame);
            setState('live');
            retry = 0;
          } else {
            setState('unavailable');
          }
        } catch {
          socket.close();
        }
      };
      socket.onclose = () => {
        if (disposed) return;
        window.clearTimeout(deadline);
        setState('unavailable');
        reconnect = window.setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry++));
      };
    }
    connect();
    return () => {
      disposed = true;
      window.clearTimeout(deadline);
      window.clearTimeout(reconnect);
      socket?.close();
    };
  }, [active]);
  return { snapshot, state };
}

const priority: Record<EquipmentState, number> = { offline: 0, unavailable: 1, stale: 2, online: 3 };
const counts = () => ({ online: 0, offline: 0, stale: 0, unavailable: 0 });

export function sliceNoc(data: Snapshot, filters: Filters) {
  const scoped = Object.values(filters).some(Boolean);
  const city = filters.city.trim().toLocaleLowerCase('pt-BR');
  const sites = data.sites.filter(site => (!city || site.city?.trim().toLocaleLowerCase('pt-BR') === city) &&
    (!filters.site || String(site.id) === filters.site));
  const siteIds = new Set(sites.map(row => row.id));
  const olts = data.olts.filter(olt => (!(filters.city || filters.site) || (olt.site_id !== null && siteIds.has(olt.site_id))) &&
    (!filters.olt || String(olt.id) === filters.olt));
  const oltIds = new Set(olts.map(row => row.id));
  const ports = data.ports.filter(port => oltIds.has(port.olt_id) && (!filters.pon || String(port.id) === filters.pon));
  const ponIds = new Set(ports.map(row => row.id));
  const selectedOlts = filters.pon ? new Set(ports.map(row => row.olt_id)) : oltIds;
  const selectedSites = filters.olt || filters.pon
    ? new Set(olts.filter(olt => selectedOlts.has(olt.id)).flatMap(olt => olt.site_id === null ? [] : [olt.site_id]))
    : siteIds;
  const inScope = (ids: number[]) => !scoped || ids.some(id => ponIds.has(id));
  const onus = data.onus.filter(row => inScope(row.pon_ids));
  const onuIndex = new Map(data.onus.map(row => [row.id, row]));
  const ctos = data.ctos.filter(row => inScope(data.scope_assets[row.id] ?? [])).map(row => {
    const affected = row.onus.filter(id => onuIndex.get(id)?.affected).length;
    return { ...row, affected, down: row.onus.length >= 2 && affected === row.onus.length };
  });
  const assets = new Set([...selectedOlts,
    ...Object.entries(data.scope_assets).filter(([, ids]) => inScope(ids)).map(([id]) => Number(id)),
  ]);
  if (!filters.olt && !filters.pon) {
    for (const [id, site] of Object.entries(data.asset_sites)) {
      if (siteIds.has(site)) assets.add(Number(id));
    }
  }
  const cables = new Set(Object.entries(data.scope_cables).filter(([, ids]) => inScope(ids)).map(([id]) => Number(id)));
  const sessions = data.sessions.filter(row => !scoped || (row.pon_id !== null && ponIds.has(row.pon_id)));
  const customers = new Map<number, EquipmentState>();
  const sessionCounts = counts();
  for (const row of sessions) {
    sessionCounts[row.state]++;
    const previous = customers.get(row.customer_id);
    // A closed service confirms offline only when all of this customer's services report closed.
    if (previous === undefined || priority[row.state] > priority[previous]) {
      customers.set(row.customer_id, row.state);
    }
  }
  const clientCounts = counts();
  for (const state of customers.values()) clientCounts[state]++;
  const backbone = data.backbone.filter(link => !scoped || [link.site_a, link.site_z].some(id => id !== null && selectedSites.has(id)));
  const alarms = data.alarms.filter(alarm => !scoped || (alarm.asset_id !== null && assets.has(alarm.asset_id)));
  const links = new Set(backbone.map(link => link.id));
  const diagnoses = (data.diagnoses ?? []).filter(row => {
    if (!scoped) return true;
    if (row.related_pon_ids?.length) return row.related_pon_ids.some(id => ponIds.has(id));
    if (row.pon_id !== null) return ponIds.has(row.pon_id);
    if (row.link_id !== null) return links.has(row.link_id);
    return row.asset_id !== null && assets.has(row.asset_id);
  });
  return { scoped, sites: selectedSites, assets, cables, olts: olts.filter(olt => selectedOlts.has(olt.id)), ports, onus, ctos,
    customers, clientCounts, sessionCounts, backbone, alarms, diagnoses,
    localizations: (data.localization?.results ?? []).filter(row => !scoped || ponIds.has(row.pon_id)),
    incidents: (data.incidents ?? []).filter(row => !scoped || ponIds.has(row.pon_id)) };
}
