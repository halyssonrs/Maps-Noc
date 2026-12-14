import type { FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map } from 'maplibre-gl';

const id = 'noc-incident-heat';
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function installHeatmap(map: Map): void {
  if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty });
  if (map.getLayer(id)) return;
  // Below inventory icons and labels. Not a selectable/clickable network feature.
  map.addLayer({
    id, type: 'heatmap', source: id, layout: { visibility: 'none' },
    paint: {
      'heatmap-weight': ['interpolate', ['linear'], ['get', 'incident_count'], 1, .35, 3, .65, 10, 1],
      'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 3, 16, 13, 28, 19, 40],
      'heatmap-intensity': 1.1,
      'heatmap-opacity': .76,
      'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
        0, 'rgba(48,92,198,0)', .18, '#3f8af5', .45, '#f5cf57', .72, '#fb8f3a', 1, '#ff5269'],
    },
  }, map.getLayer('noc-pop-site') ? 'noc-pop-site' : undefined);
}

export function syncHeatmap(map: Map, data: FeatureCollection | null | undefined): void {
  const source = map.getSource(id) as GeoJSONSource | undefined;
  if (!source || !map.getLayer(id)) return;
  source.setData(data ?? empty);
  map.setLayoutProperty(id, 'visibility', data?.features.length ? 'visible' : 'none');
}
