import type { NetworkTarget } from './networkInspectorModel';
import { hardwareSprite } from './hardwareMapSymbols';
import { markerHousingColor } from './assetMapSymbols';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import type { MapState } from './noc';

export type Coordinate = [number, number];
export type PointKind = 'pop' | 'splitter' | 'ont' | 'pole' | 'cto' | 'splice' | 'customer' | 'equipment';
export type NetworkKind = PointKind | 'fiber' | 'backbone';

export interface NetworkInfo {
  map_color?: string;
  marker_icon?: string;
  registered_fibers?: number;
  marker_offset?: 'left' | 'right';
  kind: NetworkKind;
  name: string;
  detail: string;
  asset_id?: number;
  operational_status?: MapState;
}

export type SearchResult = { label: string; detail: string } & (
  { coordinate: Coordinate; target?: never } | { target: NetworkTarget; coordinate?: never }
);

export const center: Coordinate = [-46.6108, -23.5512];

export const categories = [
  { id: 'pop', name: 'POPs e OLTs', color: '#48d8ef' },
  { id: 'equipment', name: 'Equipamentos do POP', color: '#7ee0b0' },
  { id: 'splitter', name: 'Splitters', color: '#f5b65e' },
  { id: 'ont', name: 'Terminais ONT', color: markerHousingColor('ont') },
  { id: 'fiber', name: 'Cabos ópticos', color: '#44d7ea' },
  { id: 'backbone', name: 'Backbone', color: '#a98aff' },
  { id: 'pole', name: 'Postes', color: '#a8bcd2' },
  { id: 'splice', name: 'Caixas de emenda', color: markerHousingColor('splice') },
  { id: 'cto', name: 'CTOs', color: markerHousingColor('cto') },
  { id: 'customer', name: 'Clientes', color: '#f5a0bf' },
] as const;

function asset(coordinates: Coordinate, kind: PointKind, name: string, detail: string, marker_icon?: string): Feature<Point, NetworkInfo> {
  return { type: 'Feature', id: `demo:${kind}:${name}`, properties: { kind, name, detail, ...(marker_icon ? { marker_icon } : {}) }, geometry: { type: 'Point', coordinates } };
}

function connection(coordinates: Coordinate[], kind: 'fiber' | 'backbone', name: string, detail: string): Feature<LineString, NetworkInfo> {
  return { type: 'Feature', id: `demo:${kind}:${name}`, properties: { kind, name, detail }, geometry: { type: 'LineString', coordinates } };
}

export const assets = [
  asset([-46.6100, -23.5500], 'pop', 'POP-DEMO', '4 OLTs · Huawei, ZTE, Parks e Intelbras'),
  asset([-46.6250, -23.5400], 'pop', 'CORE-02', 'Roteador de agregação · 100 Gbps', hardwareSprite('router', null, null, 'rack')),
  asset([-46.6050, -23.5500], 'splitter', 'SPLIT-N1', 'Primeiro nível · PON 0/1/0'),
  asset([-46.6010, -23.5500], 'splitter', 'SPLIT-N2', 'Segundo nível · alimentado por SPLIT-N1'),
  asset([-46.5980, -23.5480], 'ont', 'ONT-DEMO-01', 'Serviço PPPoE · ACS-DEMO-01'),
  asset([-46.5980, -23.5520], 'ont', 'ONT-DEMO-02', 'Serviço PPPoE · ACS-DEMO-02'),
  asset([-46.6030, -23.5530], 'ont', 'ONT-DEMO-03', 'Serviço PPPoE · ACS-DEMO-03'),
  asset([-46.6000, -23.5538], 'ont', 'ONT-DEMO-04', 'Terminal fictício · ramal leste'),
  asset([-46.6136, -23.5570], 'splitter', 'SPLIT-SUL', 'Primeiro nível · ramal sul'),
  asset([-46.6090, -23.5605], 'ont', 'ONT-DEMO-05', 'Terminal fictício · ramal sul'),
  asset([-46.6065, -23.5594], 'ont', 'ONT-DEMO-06', 'Terminal fictício · ramal sul'),
];

export const connections = [
  connection([[-46.6100, -23.5500], [-46.6083, -23.5490], [-46.6070, -23.5490], [-46.6050, -23.5500]], 'fiber', 'FEEDER-DEMO', 'Alimentador · POP-DEMO → SPLIT-N1'),
  connection([[-46.6050, -23.5500], [-46.6038, -23.5508], [-46.6010, -23.5500]], 'fiber', 'DIST-DEMO', 'Distribuição · SPLIT-N1 → SPLIT-N2'),
  connection([[-46.6010, -23.5500], [-46.6004, -23.5486], [-46.5980, -23.5480]], 'fiber', 'DROP-01', 'SPLIT-N2 → ONT-DEMO-01'),
  connection([[-46.6010, -23.5500], [-46.5999, -23.5512], [-46.5980, -23.5520]], 'fiber', 'DROP-02', 'SPLIT-N2 → ONT-DEMO-02'),
  connection([[-46.6050, -23.5500], [-46.6045, -23.5517], [-46.6030, -23.5530]], 'fiber', 'DROP-03', 'SPLIT-N1 → ONT-DEMO-03'),
  connection([[-46.6010, -23.5500], [-46.6012, -23.5524], [-46.6000, -23.5538]], 'fiber', 'DROP-04', 'SPLIT-N2 → ONT-DEMO-04'),
  connection([[-46.6100, -23.5500], [-46.6122, -23.5506], [-46.6141, -23.5534], [-46.6136, -23.5570]], 'fiber', 'DIST-SUL', 'Distribuição · POP-DEMO → SPLIT-SUL'),
  connection([[-46.6136, -23.5570], [-46.6120, -23.5584], [-46.6090, -23.5605]], 'fiber', 'DROP-05', 'SPLIT-SUL → ONT-DEMO-05'),
  connection([[-46.6136, -23.5570], [-46.6109, -23.5574], [-46.6090, -23.5588], [-46.6065, -23.5594]], 'fiber', 'DROP-06', 'SPLIT-SUL → ONT-DEMO-06'),
  connection([[-46.6250, -23.5400], [-46.6230, -23.5430], [-46.6173, -23.5449], [-46.6150, -23.5483], [-46.6100, -23.5500]], 'backbone', 'BB-DEMO-100G', 'CORE-02 ↔ POP-DEMO · 100 Gbps'),
];

export const demoAddresses: SearchResult[] = [
  { label: 'Avenida da Fibra, 100', detail: 'Endereço fictício · POP-DEMO', coordinate: [-46.6100, -23.5500] },
  { label: 'Rua dos Splitters, 42', detail: 'Endereço fictício · SPLIT-N1', coordinate: [-46.6050, -23.5500] },
  { label: 'Rua das Conexões, 28', detail: 'Endereço fictício · ONT-DEMO-01', coordinate: [-46.5980, -23.5480] },
  { label: 'Alameda da Luz, 250', detail: 'Endereço fictício · SPLIT-SUL', coordinate: [-46.6136, -23.5570] },
];

export function featureCollection<G extends Point | LineString, P>(features: Feature<G, P>[]): FeatureCollection<G, P> {
  return { type: 'FeatureCollection', features };
}
