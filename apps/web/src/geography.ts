import { kml } from '@tmcw/togeojson';
import type { Feature, FeatureCollection, Geometry, GeoJsonProperties } from 'geojson';
import { assets, demoAddresses, type Coordinate, type SearchResult } from './data';

const radians = Math.PI / 180;
const maxImportBytes = 5 * 1024 * 1024;
export const maxImportFeatures = 10_000;

export function routeLength(points: Coordinate[]): number {
  let meters = 0;
  for (let index = 1; index < points.length; index++) {
    const [lon1, lat1] = points[index - 1].map((value) => value * radians);
    const [lon2, lat2] = points[index].map((value) => value * radians);
    const hav = Math.sin((lat2 - lat1) / 2) ** 2
      + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;
    meters += 2 * 6_371_008.8 * Math.asin(Math.sqrt(Math.min(1, hav)));
  }
  return meters;
}

export function formatDistance(meters: number): string {
  return meters < 1000
    ? `${Math.round(meters).toLocaleString('pt-BR')} m`
    : `${(meters / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`;
}

export function validPosition(value: unknown): value is Coordinate {
  return Array.isArray(value) && value.length >= 2 && value.every(Number.isFinite)
    && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function positions(value: unknown, minimum: number): value is Coordinate[] {
  return Array.isArray(value) && value.length >= minimum && value.every(validPosition);
}

function ring(value: unknown): boolean {
  return positions(value, 4) && value[0][0] === value.at(-1)?.[0] && value[0][1] === value.at(-1)?.[1];
}

function polygon(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(ring);
}

function validGeometry(value: unknown, depth = 0): value is Geometry {
  if (!record(value) || depth > 12) return false;
  const { coordinates } = value;
  switch (value.type) {
    case 'Point': return validPosition(coordinates);
    case 'MultiPoint': return positions(coordinates, 1);
    case 'LineString': return positions(coordinates, 2);
    case 'MultiLineString': return Array.isArray(coordinates) && coordinates.length > 0 && coordinates.every((line) => positions(line, 2));
    case 'Polygon': return polygon(coordinates);
    case 'MultiPolygon': return Array.isArray(coordinates) && coordinates.length > 0 && coordinates.every(polygon);
    case 'GeometryCollection':
      return Array.isArray(value.geometries) && value.geometries.length > 0
        && value.geometries.every((geometry) => validGeometry(geometry, depth + 1));
    default: return false;
  }
}

function validateGeoJson(input: unknown): FeatureCollection {
  if (!record(input)) throw new Error('O arquivo não contém GeoJSON válido.');
  const entries = input.type === 'FeatureCollection' ? input.features : [input];
  if (!Array.isArray(entries) || entries.length > maxImportFeatures) {
    throw new Error('A coleção deve conter até 10.000 feições.');
  }
  const features: Feature[] = [];
  for (const entry of entries) {
    if (!record(entry)) throw new Error('Há uma feição inválida no arquivo.');
    const geometry = entry.type === 'Feature' ? entry.geometry : entry;
    if (geometry === null) continue;
    if (!validGeometry(geometry)) throw new Error('Há uma geometria inválida ou fora de longitude/latitude WGS 84.');
    const properties: GeoJsonProperties = entry.type === 'Feature' && record(entry.properties) ? entry.properties : {};
    features.push({ type: 'Feature', geometry, properties });
  }
  if (!features.length) throw new Error('O arquivo não contém geometrias que possam ser exibidas.');
  return { type: 'FeatureCollection', features };
}

export async function readGeodata(file: File): Promise<FeatureCollection> {
  if (file.size > maxImportBytes) throw new Error('O arquivo excede o limite de 5 MB.');
  const content = await file.text();
  if (/\.kml$/i.test(file.name)) {
    if (/<!DOCTYPE/i.test(content)) throw new Error('KML com declaração DOCTYPE não é aceito.');
    const document = new DOMParser().parseFromString(content, 'application/xml');
    if (document.documentElement.localName !== 'kml' || document.getElementsByTagName('parsererror').length) {
      throw new Error('O arquivo não contém KML válido.');
    }
    return validateGeoJson(kml(document));
  }
  if (!/\.(geojson|json)$/i.test(file.name)) throw new Error('Selecione um arquivo GeoJSON ou KML.');
  try {
    return validateGeoJson(JSON.parse(content));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('O arquivo não contém JSON válido.');
    throw error;
  }
}

export function geographicBounds(collection: FeatureCollection): [Coordinate, Coordinate] {
  const min: Coordinate = [180, 90];
  const max: Coordinate = [-180, -90];

  function visit(value: unknown): void {
    if (validPosition(value)) {
      min[0] = Math.min(min[0], value[0]);
      min[1] = Math.min(min[1], value[1]);
      max[0] = Math.max(max[0], value[0]);
      max[1] = Math.max(max[1], value[1]);
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    }
  }

  function visitGeometry(geometry: Geometry): void {
    if (geometry.type === 'GeometryCollection') geometry.geometries.forEach(visitGeometry);
    else visit(geometry.coordinates);
  }

  collection.features.forEach((feature) => visitGeometry(feature.geometry));
  return [min, max];
}

function searchable(value: string): string {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function searchDemo(query: string, inventoryResults?: SearchResult[], includeDemoAddresses = true): SearchResult[] {
  const normalized = searchable(query);
  if (!normalized) return [];
  const terms = normalized.split(/\s+/);
  const assetResults = assets.map(({ properties, geometry }) => ({
    label: properties.name, detail: properties.detail, coordinate: geometry.coordinates as Coordinate,
  }));
  return [...(includeDemoAddresses ? demoAddresses : []), ...(inventoryResults ?? assetResults)].flatMap((result) => {
    const label = searchable(result.label);
    const text = `${label} ${searchable(result.detail)}`;
    if (!terms.every((term) => text.includes(term))) return [];
    const score = label === normalized ? 2 : terms.every((term) => label.includes(term)) ? 1 : 0;
    return [{ result, score }];
  }).sort((a, b) => b.score - a.score).slice(0, 8).map(({ result }) => result);
}

export async function searchPhoton(endpoint: string, query: string, signal: AbortSignal): Promise<SearchResult[]> {
  const url = new URL(endpoint, window.location.origin);
  if (url.protocol !== 'https:' && url.origin !== window.location.origin) {
    throw new Error('Configure um geocodificador HTTPS ou da mesma origem.');
  }
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '6');
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('Geocodificador indisponível no momento.');
  const body: unknown = await response.json();
  if (!record(body) || !Array.isArray(body.features)) return [];
  return body.features.flatMap((feature: unknown): SearchResult[] => {
    if (!record(feature) || !record(feature.geometry) || feature.geometry.type !== 'Point'
      || !validPosition(feature.geometry.coordinates) || !record(feature.properties)) return [];
    const { name, street, housenumber, city, state } = feature.properties;
    const label = [name ?? street, housenumber].filter((field) => typeof field === 'string').join(', ');
    const detail = [city, state].filter((field) => typeof field === 'string').join(' · ');
    return label ? [{ label, detail, coordinate: feature.geometry.coordinates }] : [];
  });
}
