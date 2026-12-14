import type { FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map } from 'maplibre-gl';

const id = 'noc-preventive-cto';
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function installPreventive(map: Map) {
  if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty });
  if (!map.getLayer(id)) map.addLayer({
    id, type: 'circle', source: id, layout: { visibility: 'none' },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 7, 13, 13, 18, 18],
      'circle-color': '#8d57f4', 'circle-opacity': .13,
      'circle-stroke-color': '#a474ff', 'circle-stroke-width': 3, 'circle-stroke-opacity': .95,
    },
  }, map.getLayer('noc-pop-site') ? 'noc-pop-site' : undefined);
}

export function syncPreventive(map: Map, data?: FeatureCollection | null) {
  const source = map.getSource(id) as GeoJSONSource | undefined;
  if (!source || !map.getLayer(id)) return;
  source.setData(data ?? empty);
  map.setLayoutProperty(id, 'visibility', data?.features.length ? 'visible' : 'none');
}
