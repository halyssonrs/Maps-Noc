import type { Feature, LineString } from 'geojson';
import type { StyleSpecification } from 'maplibre-gl';
import { center, featureCollection, type Coordinate } from './data';

export const defaultStyle = 'https://tiles.openfreemap.org/styles/dark';

function road(coordinates: Coordinate[], major: boolean): Feature<LineString, { major: boolean }> {
  return { type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { major } };
}

export function schematicStyle(): StyleSpecification {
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
