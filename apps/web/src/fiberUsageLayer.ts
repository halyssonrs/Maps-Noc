import type { FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map } from 'maplibre-gl';
import { fiberUsageColors } from './fiberUsage';

const id = 'noc-fiber-usage';
const outline = 'noc-fiber-usage-outline';
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function installFiberUsage(map: Map): void {
  if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty });
  const before = map.getLayer('noc-fiber-count') ? 'noc-fiber-count' : undefined;
  if (!map.getLayer(outline)) map.addLayer({
    id: outline, type: 'line', source: id,
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#1c293a', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 5.4, 18, 8.2], 'line-opacity': .9 },
  }, before);
  if (!map.getLayer(id)) map.addLayer({
    id, type: 'line', source: id,
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['match', ['get', 'state'],
        'free', fiberUsageColors.free, 'occupied', fiberUsageColors.occupied,
        'reserved', fiberUsageColors.reserved, 'maintenance', fiberUsageColors.maintenance, fiberUsageColors.unknown],
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 3.6, 18, 5.3], 'line-opacity': .97,
    },
  }, before);
}

export function syncFiberUsage(map: Map, data: FeatureCollection | null | undefined): void {
  const source = map.getSource(id) as GeoJSONSource | undefined;
  if (!source || !map.getLayer(id) || !map.getLayer(outline)) return;
  source.setData(data ?? empty);
  const visibility = data?.features.length ? 'visible' : 'none';
  map.setLayoutProperty(id, 'visibility', visibility);
  map.setLayoutProperty(outline, 'visibility', visibility);
}
