export type EquipmentState = 'online' | 'offline' | 'stale' | 'unavailable';
export type Vendor = 'Huawei' | 'Parks' | 'ZTE' | 'Intelbras';
export type Metric = 'availability' | 'traffic_in' | 'traffic_out' | 'pon_state' | 'onu_online' | 'onu_offline';
export const vendors: Vendor[] = ['Huawei', 'Parks', 'ZTE', 'Intelbras'];
export const stateLabels: Record<EquipmentState, string> = {
  online: 'Online', offline: 'Offline', stale: 'Desatualizado', unavailable: 'Indisponível',
};
export const metricLabels: Record<Metric, string> = {
  availability: 'Disponibilidade do equipamento', traffic_in: 'Tráfego RX', traffic_out: 'Tráfego TX',
  pon_state: 'Status da porta PON', onu_online: 'ONUs online', onu_offline: 'ONUs offline',
};
export interface SyncStatus {
  mode: 'demo' | 'live' | null;
  last_success: number | null;
  last_attempt: number | null;
  failure: string | null;
  refresh_requested: boolean;
}
export interface AssetState {
  asset_id: number;
  host_id: string | null;
  status: EquipmentState;
  observed_at: number | null;
}
export interface Status { sync: SyncStatus; assets: AssetState[] }
export interface Mapping {
  id: number;
  vendor: Vendor;
  template: string;
  metric: Metric;
  item_key: string;
  max_age_seconds: number;
  traffic_unit: string | null;
  online_value: string | null;
  offline_value: string | null;
}
export interface ZabbixConfig {
  groups: { id: string; name: string }[];
  templates: string[];
  mappings: Mapping[];
}
export interface Host {
  id: string;
  code: string;
  name: string;
  monitored: boolean;
  group_ids: string[];
  templates: string[];
  asset_code?: string | null;
}
export interface Item {
  id: string;
  key: string;
  name: string;
  units: string;
  active: boolean;
  supported: boolean;
  sample_at: number | null;
  value: string | null;
}
export interface Sample {
  metric: Exclude<Metric, 'availability'>;
  target: string;
  quality: 'fresh' | 'stale' | 'unavailable';
  sample_at: number | null;
  value: number | 'online' | 'offline' | null;
  item_key: string | null;
}
export interface HostDetails {
  host: Host;
  binding: { asset_id: number; asset_code: string } | null;
  vendor: Vendor | null;
  status: EquipmentState;
  observed_at: number | null;
  items: Item[];
  problems: { id: string; name: string; severity: number; opened_at: number; acknowledged: boolean }[];
  telemetry: Sample[];
  sync: SyncStatus;
}

export async function zabbixRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `/api/v1/monitoring${path}`;
  const options = {
    ...init, headers: { 'Content-Type': 'application/json', ...init.headers },
  };
  let response = await fetch(url, options);
  if ((!init.method || init.method === 'GET') && response.status === 503) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    response = await fetch(url, options);
  }
  if (response.status === 204) return undefined as T;
  const body = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  if (!response.ok || body === null) {
    const detail = typeof body?.detail === 'string' ? body.detail : body?.detail?.[0]?.msg;
    throw new Error(detail?.replace(/^Value error, /, '') || 'Serviço de monitoramento indisponível.');
  }
  return body as T;
}

export function sampleTime(seconds: number | null): string {
  if (!seconds) return 'Sem amostra';
  return new Date(seconds * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
}

export function rate(value: number): string {
  const [amount, unit] = value >= 1e9 ? [value / 1e9, 'Gb/s'] :
    value >= 1e6 ? [value / 1e6, 'Mb/s'] : value >= 1e3 ? [value / 1e3, 'kb/s'] : [value, 'b/s'];
  return `${amount.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${unit}`;
}
