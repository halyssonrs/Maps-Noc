import type { CablingEndpoint, CablingModel } from './cabling';
import { hardwareSprite, isHardwareKind, type MarkerStyle } from './hardwareMapSymbols';
import { isOpticalMarkerKind, markerSprite, type MarkerColor } from './assetMapSymbols';
import { cableMapColor } from './cableMapColors';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import type { Coordinate, NetworkInfo, PointKind, SearchResult } from './data';
import type { MapState } from './noc';

interface PointGeometry extends Point { coordinates: Coordinate }
interface LineGeometry extends LineString { coordinates: Coordinate[] }

export interface LocationRecord {
  catalog_code?: string | null;
  city?: string | null;
  project_id?: number | null;
  id: number;
  code: string;
  name: string;
  notes: string;
  geometry: PointGeometry | null;
}

export type AssetKind = 'olt' | 'pole' | 'splice' | 'cto' | 'splitter' | 'ont' | 'odf' | 'router' | 'switch' | 'rack' | 'dio' | 'server' | 'patch_cord' | 'optical_module' | 'equipment';
export type LinkKind = 'fiber' | 'split' | 'patch';
export type InventoryKind = 'pop' | AssetKind | 'pon' | 'optical' | 'cable' | 'customer';
export type CatalogKind = InventoryKind | 'ethernet' | 'service' | 'backbone';
export interface CatalogTypeCode { kind: CatalogKind; code: string }
const automaticCodeKinds = new Set<InventoryKind>(['pop', 'pole', 'cto', 'ont', 'olt', 'switch']);

export function hasAutomaticCode(kind: InventoryKind) {
  return automaticCodeKinds.has(kind);
}

export type InventoryTable = 'sites' | 'assets' | 'ports' | 'cables' | 'customers';

export interface Asset extends LocationRecord {
  marker_color?: MarkerColor | null;
  marker_style?: MarkerStyle | null;
  kind: AssetKind;
  site_id: number | null;
  mount_id: number | null;
  vendor: string | null;
  model: string | null;
  template_id: number | null;
  serial_number: string | null;
  ip_address?: string | null;
  cto_capacity: number | null;
  capacity: number | null;
  slot_count: number | null;
  slot: number | null;
  rack_height_u?: number | null;
  splitter_profile?: SplitterProfile | null;
}

export interface SplitterProfile { mode: 'balanced' | 'unbalanced' | 'custom'; outputs: number; shares: number[]; excess_db: number | null; insertion_db?: (number | null)[] | null }

export interface Port {
  cabling?: CablingEndpoint;
  catalog_code?: string | null;
  id: number;
  asset_id: number;
  label: string;
  kind: 'pon' | 'optical' | 'ethernet';
  direction: 'in' | 'out' | null;
  notes: string;
  technology: string;
  media: string;
  connector: string | null;
  tx_class: string | null;
  module_profile_code?: string | null;
  module_profile_label?: string | null;
  module_form_factor?: string | null;
  module_part_number?: string | null;
  tx_power_dbm: number | null;
  rx_power_dbm: number | null;
  min_rx_dbm: number | null;
  max_loss_db: number | null;
  zabbix_item_key: string | null;
  zabbix_rx_key?: string | null;
  zabbix_tx_key?: string | null;
  zabbix_metric_role: string | null;
  zabbix_max_age_seconds: number;
  revision: number;
  updated_at: string | null;
  editor_fiber_id?: number | null;
}

export interface PortAsset {
  id: number;
  code: string;
  name: string;
  kind: AssetKind;
  vendor: string | null;
  model: string | null;
  serial_number: string | null;
  ip_address?: string | null;
}

export interface PortSite {
  id: number;
  code: string;
  name: string;
  city: string | null;
}

export interface PortService {
  id: number;
  code: string;
  pppoe_login: string;
  active: boolean;
  customer_id: number | null;
  customer_code: string | null;
  customer_name: string | null;
}

export interface PortHistoryItem {
  id: number;
  changed_at: string;
  actor_id: number | null;
  action: 'update' | 'comment';
  field: string | null;
  old_value: unknown;
  new_value: unknown;
  note: string;
}

export interface PortZabbix {
  available: boolean;
  quality: string;
  mode: string | null;
  host: string | null;
  host_id: number | null;
  item_key: string | null;
  role: string | null;
  value: number | null;
  units: string | null;
  sample_at: number | null;
  reason: string | null;
}

export interface TransceiverProfile {
  code: string;
  label: string;
  family: 'GPON' | 'XGS-PON' | 'ETHERNET';
  form_factor: string;
  variant: string | null;
  commercial: boolean;
  nominal_reach_m?: number | null;
}

export interface OnuRxSample {
  quality: 'fresh' | 'stale' | 'unavailable';
  mode: 'live' | 'demo' | null;
  origin: 'olt' | 'onu';
  pon_port_id: number | null;
  expires_at?: number;
  sample_at?: number;
  dbm?: number;
  host?: string;
  item_key?: string;
}

export interface PortDetail {
  module_profiles?: TransceiverProfile[];
  port: Port;
  asset: PortAsset | null;
  site: PortSite | null;
  service: PortService | null;
  zabbix: PortZabbix | null;
  onu_rx?: OnuRxSample | null;
  history: PortHistoryItem[];
}

export interface PortOpticalUpdate {
  technology?: string;
  media?: string;
  connector?: string | null;
  tx_class?: string | null;
  module_profile_code?: string | null;
  module_form_factor?: string | null;
  module_part_number?: string | null;
  tx_power_dbm?: number | null;
  rx_power_dbm?: number | null;
  min_rx_dbm?: number | null;
  max_loss_db?: number | null;
  zabbix_item_key?: string | null;
  zabbix_rx_key?: string | null;
  zabbix_tx_key?: string | null;
  zabbix_metric_role?: string | null;
  zabbix_max_age_seconds?: number;
  revision: number;
  note?: string;
}

export interface CableRecord extends Omit<LocationRecord, 'geometry'> {
  map_color?: string | null;
  physical_cable_code?: string | null;
  geometry: LineGeometry;
  pole_ids: number[];
  template_id: number | null;
  reserve_m: number;
  route_m: number;
  measured_m?: number | null;
  vendor?: string | null;
  model?: string | null;
  construction?: CableTemplate['construction'] | null;
  tube_count?: number | null;
  origin_asset_id?: number | null;
  destination_asset_id?: number | null;
  origin_site_id?: number | null;
  destination_site_id?: number | null;
}

export interface CatalogMetadata {
  code?: string;
  dimensions_mm?: { width?: number; height?: number; depth?: number } | null;
  has_image?: boolean;
}

export function matchesModel(item: CatalogMetadata & { name: string; model: string | null; vendor: string | null }, query: string) {
  return [item.code, item.name, item.vendor, item.model].join(' ').toLocaleLowerCase('pt-BR')
    .includes(query.toLocaleLowerCase('pt-BR').trim());
}

export interface EquipmentTemplate extends CatalogMetadata {
  cabling?: CablingModel | null;
  rack_height_u?: number | null;
  id: number;
  name: string;
  kind: AssetKind;
  vendor: string | null;
  model: string | null;
  cto_capacity: number | null;
  capacity: number | null;
  slot_count: number | null;
  splitter_catalog?: {
    technology: 'PLC' | 'FBT'; inputs: number; outputs: number; shares: number[];
  } | null;
  ports: Pick<Port, 'kind' | 'label' | 'direction'>[];
}

export interface CableTemplate extends CatalogMetadata {
  id: number;
  name: string;
  construction: 'asu' | 'as' | 'duct' | 'drop' | 'other';
  vendor: string | null;
  model: string | null;
  strand_count: number;
  fibers_per_tube: number | null;
  tube_count?: number | null;
  fiber_colors?: string[];
  tube_colors?: string[];
  color_standard?: 'legacy' | 'abnt' | 'tia598' | 'custom';
  fiber_type?: 'G.652D' | 'G.657A1' | 'G.657A2' | null;
  attenuation_db_km?: Record<string, number>;
  fiber_marks?: string[];
  tube_marks?: string[];
}

export const constructionNames: Record<CableTemplate['construction'], string> = {
  asu: 'ASU', as: 'AS (autossustentado)', duct: 'Subterrâneo (duto)', drop: 'Drop', other: 'Personalizado',
};

export type FiberState = 'free' | 'reserved' | 'maintenance';
export type FiberStatus = FiberState | 'occupied';
export interface Fiber {
  id: number; cable_id: number; strand: number; inventory_state?: FiberState; status?: FiberStatus;
  tube_number?: number | null; position_in_tube?: number | null;
}
export interface AccessService { catalog_code?: string | null; id: number; code: string; customer_id: number; ont_port_id: number; active: boolean }
export interface InventoryLink {
  id: number;
  upstream_port_id: number;
  downstream_port_id: number;
  kind: LinkKind;
  fiber_id: number | null;
  cord_template_id?: number | null;
  secondary_dio_port_id?: number | null;
  cord_model_name?: string | null;
  continuous?: boolean;
  splice_in_edge_id?: number | null;
  splice_out_edge_id?: number | null;
  notes: string;
}

export interface CTOOccupancy { id: number; capacity: number | null; registered: number; occupied: number; available: number | null }

export interface GisProject {
  id: number; code: string; name: string; city: string; region: string; site_id: number; archived: boolean;
}

export interface PendingCto {
  id: number;
  batch_id: number;
  code: string;
  name: string;
  geometry: PointGeometry;
}

export interface RackLayout {
  rack_id: number;
  start_unit: number;
  descending: boolean;
}

export interface RackPlacement {
  rack_id: number;
  asset_id: number;
  unit: number | null;
  height: number;
  face: 'front' | 'rear' | null;
  full_depth: boolean | null;
}

export interface Inventory {
  rack_layouts?: RackLayout[];
  rack_placements?: RackPlacement[];
  pending_ctos?: PendingCto[];
  catalog_type_codes?: CatalogTypeCode[];
  projects?: GisProject[];
  sites: LocationRecord[];
  assets: Asset[];
  ports: Port[];
  cables: CableRecord[];
  fibers: Fiber[];
  customers: LocationRecord[];
  services: AccessService[];
  links: InventoryLink[];
  ctos: CTOOccupancy[];
  equipment_templates: EquipmentTemplate[];
  cable_templates: CableTemplate[];
  backbone_ports?: { id: number }[];
  backbone: { catalog_code?: string | null; id: number; code: string; capacity_bps: number; geometry: LineGeometry }[];
}

function distanceMeters(a: Coordinate, b: Coordinate): number {
  const radius = 6_371_000;
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const deltaLatitude = toRadians(b[1] - a[1]);
  const deltaLongitude = toRadians(b[0] - a[0]);
  const haversine =
    Math.sin(deltaLatitude / 2) ** 2
    + Math.cos(toRadians(a[1])) * Math.cos(toRadians(b[1])) * Math.sin(deltaLongitude / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(haversine));
}

export function nearestPole(
  point: Coordinate,
  data: Inventory | null,
  maxMeters = 25,
): Asset | undefined {
  if (!data) return undefined;
  let closest: { asset: Asset; distance: number } | undefined;
  for (const asset of data.assets) {
    if (asset.kind !== 'pole' || !asset.geometry) continue;
    const distance = distanceMeters(point, asset.geometry.coordinates);
    if (distance <= maxMeters && (!closest || distance < closest.distance)) {
      closest = { asset, distance };
    }
  }
  return closest?.asset;
}

export interface TraceStep {
  port_id: number;
  port_label: string;
  asset_id: number;
  asset_kind: AssetKind;
  asset_code: string;
  asset_name: string;
  geometry: PointGeometry | null;
  next_kind: LinkKind | null;
  continuous?: boolean;
  cable_code: string | null;
  strand: number | null;
  cable_geometry: LineGeometry | null;
}

export interface Trace { complete: boolean; customer: LocationRecord; service: string | null; steps: TraceStep[] }

export const inventoryTitles: Record<InventoryKind, string> = {
  pop: 'POP', olt: 'OLT', pon: 'Porta PON', pole: 'Poste', cable: 'Cabo óptico',
  splice: 'Caixa de emenda', cto: 'CTO', splitter: 'Splitter', ont: 'ONU',
  customer: 'Cliente', optical: 'Porta óptica', odf: 'DIO', router: 'Roteador', switch: 'Switch',
  rack: 'Rack', dio: 'DIO', server: 'Servidor', patch_cord: 'Patch cord', optical_module: 'Módulo óptico', equipment: 'Equipamento genérico',
};

export const catalogTypeTitles: Record<CatalogKind, string> = {
  ...inventoryTitles,
  odf: 'DIO (ODF)', ethernet: 'Porta Ethernet', service: 'Serviço PPPoE', backbone: 'Backbone',
};

export function resolveCatalogCode(data: Inventory, kind: CatalogKind, modelCode?: string | null) {
  if (modelCode && !modelCode.startsWith('AUTO-')) return modelCode;
  return data.catalog_type_codes?.find((entry) => entry.kind === kind)?.code ?? modelCode ?? null;
}

export const types = ['pop', 'olt', 'pon', 'pole', 'cable', 'splice', 'cto', 'splitter', 'ont', 'odf', 'switch', 'equipment', 'customer', 'optical'] as const;

export const linkTitles: Record<LinkKind, string> = { fiber: 'Fibra de cabo', split: 'Divisão em splitter', patch: 'Emenda ou jumper' };

export function inventoryTable(kind: InventoryKind): InventoryTable {
  if (kind === 'pop') return 'sites';
  if (kind === 'customer') return 'customers';
  if (kind === 'cable') return 'cables';
  if (kind === 'pon' || kind === 'optical') return 'ports';
  return 'assets';
}

async function requestJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const contentType = response.headers.get('content-type') ?? '';
  if (response.ok && response.status === 204) return undefined as T;
  if (!contentType.includes('application/json')) throw new Error('API do inventário indisponível.');
  const body = await response.json();
  if (!response.ok) {
    const detail = body.detail;
    if (typeof detail === 'string') throw new Error(detail);
    if (detail && typeof detail.message === 'string') throw new Error(detail.message);
    if (Array.isArray(detail) && detail.length) {
      const field = detail[0].loc?.slice(1).join('.');
      throw new Error(`Verifique ${field || 'os campos do formulário'} e tente novamente.`);
    }
    throw new Error('Não foi possível concluir a operação.');
  }
  return body as T;
}

export async function requestInventory<T>(path = '', options: RequestInit = {}): Promise<T> {
  return requestJson(`/api/v1/inventory${path}`, options);
}

export function requestPortDetail(portId: number): Promise<PortDetail> {
  return requestJson(`/api/v1/ports/${portId}/detail`);
}

export function updatePortOptical(portId: number, data: PortOpticalUpdate): Promise<PortDetail> {
  return requestJson(`/api/v1/ports/${portId}/optical`, { method: 'PATCH', body: JSON.stringify(data) });
}

export function portLabel(port: Port, data: Inventory): string {
  return `${data.assets.find(({ id }) => id === port.asset_id)?.code ?? 'Equipamento'} · ${port.label}`;
}

export function networkFrom(data: Inventory, statuses?: Map<number, MapState>,
                            backbone?: Map<number, MapState>, includeCustomers = true) {
  const styleKind: Partial<Record<AssetKind, PointKind>> = {
    olt: 'pop', router: 'pop', switch: 'pop', pole: 'pole', cto: 'cto', splice: 'splice',
    splitter: 'splitter', ont: 'ont', odf: 'splice',
    rack: 'equipment', dio: 'equipment', server: 'equipment', patch_cord: 'equipment', optical_module: 'equipment', equipment: 'equipment',
  };
  const positionKey = (asset: Asset) => asset.geometry?.coordinates.map(value => value.toFixed(9)).join(',');
  const polePoints = new Map(data.assets.filter(asset => asset.kind === 'pole' && asset.geometry).map(asset => [asset.id, positionKey(asset)]));
  const coincidentPoles = new Set<number>();
  const ctoPositions = new Set<string>();
  for (const asset of data.assets) {
    if (asset.geometry && (asset.kind === 'cto' || asset.kind === 'splice') && asset.mount_id != null &&
        polePoints.get(asset.mount_id) === positionKey(asset)) {
      coincidentPoles.add(asset.mount_id);
      if (asset.kind === 'cto') ctoPositions.add(`${asset.mount_id}:${positionKey(asset)}`);
    }
  }
  const offsetRight = new Set(data.assets.filter(asset => asset.kind === 'splice' && asset.mount_id != null &&
    ctoPositions.has(`${asset.mount_id}:${positionKey(asset)}`)).map(asset => asset.id));
  const nodes: Feature<Point, NetworkInfo>[] = [
    ...data.sites.filter(record => record.geometry).map((record) => ({ record, kind: 'pop' as const, description: inventoryTitles.pop, status: undefined, assetId: undefined, markerIcon: undefined })),
    ...data.assets.filter(record => record.geometry).map((record) => ({ record, kind: styleKind[record.kind] ?? 'pop',
      description: [inventoryTitles[record.kind], record.vendor, record.model].filter(Boolean).join(' · '),
      status: statuses?.get(record.id) ?? (['olt', 'ont', 'router', 'switch'].includes(record.kind) ? 'unavailable' : undefined),
      assetId: record.id, markerIcon: isOpticalMarkerKind(record.kind) ? markerSprite(record.kind, record.marker_color)
        : isHardwareKind(record.kind) ? hardwareSprite(record.kind, record.marker_color, [record.vendor, record.model].filter(Boolean).join(" "), record.marker_style) : undefined })),
    ...(includeCustomers ? data.customers : []).filter(record => record.geometry).map((record) => ({ record, kind: 'customer' as const, description: inventoryTitles.customer, status: undefined, assetId: undefined, markerIcon: undefined })),
  ].map(({ record, kind, description, status, assetId, markerIcon }) => ({
    type: 'Feature', id: `${assetId !== undefined ? 'asset' : kind === 'customer' ? 'customer' : 'site'}:${record.id}`, geometry: record.geometry!,
    properties: {
      kind, name: record.code, detail: [description, record.name === record.code ? '' : record.name].filter(Boolean).join(' · '),
      ...(assetId !== undefined ? { asset_id: assetId } : {}),
      ...(status ? { operational_status: status } : {}),
      ...(markerIcon ? { marker_icon: markerIcon } : {}),
      ...(assetId !== undefined && coincidentPoles.has(assetId) ? { marker_offset: 'left' as const } :
        assetId !== undefined && offsetRight.has(assetId) ? { marker_offset: 'right' as const } : {}),
    },
  }));
  const capacity = new Map<number, number>();
  for (const fiber of data.fibers) capacity.set(fiber.cable_id, (capacity.get(fiber.cable_id) ?? 0) + 1);
  const lines: Feature<LineString, NetworkInfo>[] = [
    ...data.cables.map(({ id, code, name, geometry, map_color }): Feature<LineString, NetworkInfo> => ({
      type: 'Feature', id: `cable:${id}`, geometry, properties: { kind: 'fiber', name: code, detail: name, map_color: cableMapColor(capacity.get(id) ?? 0, map_color),
        ...(capacity.has(id) ? { registered_fibers: capacity.get(id)! } : {}) },
    })),
    ...data.backbone.map(({ id, code, capacity_bps, geometry }): Feature<LineString, NetworkInfo> => ({
      type: 'Feature', id: `backbone:${id}`, geometry, properties: { kind: 'backbone', name: code, detail: `${capacity_bps / 1e9} Gbps` },
    })),
  ];
  return { nodes, lines };
}

export function searchInventory(data: Inventory): SearchResult[] {
  return [...data.sites, ...data.assets, ...data.customers].flatMap(({ code, name, geometry }) => geometry ? [{
    label: code, detail: name, coordinate: geometry.coordinates,
  }] : []);
}

export function traceGeometry(trace: Pick<Trace, 'steps'> & Partial<Pick<Trace, 'customer'>>): FeatureCollection {
  const features: Feature[] = [];
  for (const [index, step] of trace.steps.entries()) {
    if (step.geometry) features.push({ type: 'Feature', properties: { kind: 'trace' }, geometry: step.geometry });
    if (step.cable_geometry) {
      features.push({ type: 'Feature', properties: { kind: 'trace' }, geometry: step.cable_geometry });
    } else if (step.next_kind) {
      const next = trace.steps[index + 1];
      if (next?.geometry && step.geometry && next.asset_id !== step.asset_id) {
        features.push({ type: 'Feature', properties: { kind: 'trace' }, geometry: {
          type: 'LineString', coordinates: [step.geometry.coordinates, next.geometry.coordinates],
        } });
      }
    }
  }
  if (trace.steps.length && trace.customer?.geometry) {
    features.push({ type: 'Feature', properties: { kind: 'customer' }, geometry: trace.customer.geometry });
  }
  return { type: 'FeatureCollection', features };
}
