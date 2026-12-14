export interface NetBoxReview {
  state: string;
  previous_remote: Record<string, unknown> | null;
  previous_local: Record<string, unknown> | null;
  remote: Record<string, unknown> | null;
  local: Record<string, unknown> | null;
  different_fields: string[];
  pending: boolean;
}
export interface NetBoxReviewSummary {
  counts: Record<string, number>;
  blocked: boolean;
  location_blocked?: boolean;
  pending: number;
}

export type NetBoxAction = 'create' | 'update' | 'skip' | 'conflict';

export interface NetBoxPlanItem {
  object_type: string;
  netbox_id: number;
  action: NetBoxAction;
  title: string;
  detail: string;
  local_id: number | null;
  payload: Record<string, unknown>;
  fields: Record<string, unknown>;
  conflicts: string[];
  adopt_link?: boolean;
  review?: NetBoxReview;
}

export interface NetBoxCounts {
  create: number;
  update: number;
  skip: number;
  conflict: number;
}

export interface NetBoxParameters {
  site_ids: number[] | null;
  include_racks: boolean;
  include_device_types: boolean;
  include_ips: boolean;
  include_prefixes: boolean;
  include_vlans: boolean;
  include_connections: boolean;
}

export interface NetBoxPreview {
  id: number;
  token: string;
  parameters: NetBoxParameters;
  counts: NetBoxCounts;
  link_count?: number;
  review?: NetBoxReviewSummary | null;
  created_at: string;
  applied_at: string | null;
  total: number;
  items: NetBoxPlanItem[];
}

export interface NetBoxSite {
  id: number;
  name: string;
  slug: string;
  has_valid_location?: boolean;
  devices: number;
  racks: number;
  prefixes: number;
  vlans: number;
}

export interface NetBoxImportedObject {
  object_type: string;
  object_id: number;
  local_kind: string | null;
  local_id: number | null;
  last_action: string;
  last_seen_at: string | null;
  summary: string;
}

export interface NetBoxStatus {
  configured: boolean;
  reachable: boolean;
  read_only: boolean;
  tls_verified: boolean;
  host: string;
  version: string | null;
  error: string | null;
}

export interface NetBoxPreviewPage {
  id: number;
  token: string;
  parameters: NetBoxParameters;
  counts: NetBoxCounts;
  link_count?: number;
  review?: NetBoxReviewSummary | null;
  created_at: string;
  applied_at: string | null;
  total: number;
  items: NetBoxPlanItem[];
}

export async function netboxRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/v1/netbox${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = body?.detail;
    const message = typeof detail === 'string'
      ? detail
      : Array.isArray(detail)
        ? String((detail[0] as { msg?: string })?.msg ?? 'Falha na operação.')
        : 'Falha na operação com o NetBox.';
    throw new Error(message.replace(/^Value error, /, ''));
  }
  return body as T;
}

export const netBoxObjectLabels: Record<string, string> = {
  site: 'POP',
  location: 'Local',
  rack: 'Rack',
  manufacturer: 'Fabricante',
  device_type: 'Modelo',
  device: 'Equipamento',
  interface: 'Interface',
  ip_address: 'IP',
  prefix: 'Prefixo',
  vlan: 'VLAN',
  connection: 'Conexão',
};

export const netBoxActionLabels: Record<NetBoxAction, string> = {
  create: 'Criar',
  update: 'Atualizar',
  skip: 'Ignorar',
  conflict: 'Conflito',
};

export const netBoxObjectTypes = Object.keys(netBoxObjectLabels);

export function netBoxDateTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}
export interface NetBoxPeriodicStatus {
  last_attempt: string | null;
  last_success: string | null;
  last_update: string | null;
  state: 'waiting' | 'running' | 'ok' | 'review' | 'error';
  scope_count: number;
  updated_count: number;
  pending_count: number;
  pending: { type: string; id: number; title: string; state: string; reason: string }[];
  message: string | null;
  interval_seconds: number;
  stale: boolean;
}
