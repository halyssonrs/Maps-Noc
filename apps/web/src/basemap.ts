import { demoEnabled } from './demoMode';
import type { Feature, LineString } from 'geojson';
import type { StyleSpecification } from 'maplibre-gl';
import { center, featureCollection, type Coordinate } from './data';

export type BaseStyleId = 'liberty' | 'bright' | 'positron' | 'dark' | 'fiord';
export type BaseId = BaseStyleId | 'schematic' | 'custom';

export interface BaseStyle {
  id: BaseStyleId;
  label: string;
  description: string;
  url: string;
  /** Cores de referência lidas no estilo servido, usadas apenas no seletor. */
  preview: [string, string];
}

export const BASE_STYLES: readonly BaseStyle[] = [
  {
    id: 'liberty',
    label: 'Liberty',
    description: 'Ruas detalhadas e legíveis em dia.',
    url: 'https://tiles.openfreemap.org/styles/liberty',
    preview: ['#f8f4f0', '#9ebdff'],
  },
  {
    id: 'bright',
    label: 'Bright',
    description: 'Tons claros e cores vivas para áreas densas.',
    url: 'https://tiles.openfreemap.org/styles/bright',
    preview: ['#f8f4f0', '#aecfe2'],
  },
  {
    id: 'positron',
    label: 'Positron',
    description: 'Minimalista e clara, com pouca ornamentação.',
    url: 'https://tiles.openfreemap.org/styles/positron',
    preview: ['#f2f3f0', '#c2c8ca'],
  },
  {
    id: 'dark',
    label: 'Dark',
    description: 'Escura, com alto contraste para NOC noturno.',
    url: 'https://tiles.openfreemap.org/styles/dark',
    preview: ['#0c0c0c', '#1b1b1d'],
  },
  {
    id: 'fiord',
    label: 'Fiord',
    description: 'Azul-frio e contornos ricos, em modo noturno.',
    url: 'https://tiles.openfreemap.org/styles/fiord',
    preview: ['#45516e', '#38435c'],
  },
];

export const baseById = new Map<BaseStyleId, BaseStyle>(BASE_STYLES.map((style) => [style.id, style]));
const baseByUrl = new Map(BASE_STYLES.map((style) => [style.url, style.id] as const));

export const defaultBase: BaseStyleId = 'dark';
export const styleAttribution = '© OpenStreetMap contributors · OpenFreeMap';

export function initialBase(): BaseId {
  const configured = import.meta.env.VITE_BASEMAP_STYLE?.trim();
  if (!configured) return defaultBase;
  if (configured === 'offline') return 'schematic';
  return baseByUrl.get(configured) ?? 'custom';
}

export function baseUrlFor(base: BaseId): string {
  if (base === 'custom') return import.meta.env.VITE_BASEMAP_STYLE?.trim() ?? '';
  if (base === 'schematic') return '';
  return styleUrlFor(base);
}

export function styleUrlFor(base: BaseStyleId): string {
  return baseById.get(base)?.url ?? `https://tiles.openfreemap.org/styles/${base}`;
}

function road(coordinates: Coordinate[], major: boolean): Feature<LineString, { major: boolean }> {
  return { type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { major } };
}

export function schematicStyle(): StyleSpecification {
  if (!demoEnabled) return {
    version: 8, sources: {},
    layers: [{ id: 'schematic-background', type: 'background', paint: { 'background-color': '#101a25' } }],
  };
  const [lon, lat] = center;
  const streets = [];
  for (let i = -28; i <= 28; i++) {
    const offset = i * 0.00115;
    const meridian: Coordinate[] = [];
    const parallel: Coordinate[] = [];
    for (let j = -24; j <= 24; j++) {
      const step = j * 0.0017;
      meridian.push([lon + offset + step * 0.31 + Math.sin(j * 0.26 + i * 0.21) * 0.0015, lat + step]);
      parallel.push([lon + step, lat + offset - step * 0.23 + Math.sin(j * 0.23 + i * 0.18) * 0.0013]);
    }
    streets.push(road(meridian, i % 6 === 0), road(parallel, i % 7 === 0));
  }
  streets.push(road([
    [-46.65, -23.537], [-46.634, -23.541], [-46.623, -23.543], [-46.614, -23.546],
    [-46.609, -23.551], [-46.603, -23.555], [-46.593, -23.555], [-46.577, -23.561],
  ], true));
  return {
    version: 8,
    sources: { 'schematic-streets': { type: 'geojson', data: featureCollection(streets) } },
    layers: [
      { id: 'schematic-background', type: 'background', paint: { 'background-color': '#101a25' } },
      { id: 'schematic-streets', type: 'line', source: 'schematic-streets', paint: {
        'line-color': ['case', ['get', 'major'], '#293846', '#222e3a'],
        'line-width': ['case', ['get', 'major'], 1.8, 0.85],
      } },
    ],
  };
}