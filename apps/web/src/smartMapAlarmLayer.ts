import type { GeoJSONSource, Map } from 'maplibre-gl';
import type { ZoomAlarmCount } from './smartMapZoom';

export const zoomAlarmSource = 'noc-zoom-alarms';
const alarmLayer = 'noc-zoom-alarm-badge';

export function installZoomAlarmLayer(map: Map) {
  map.addSource(zoomAlarmSource, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: alarmLayer, type: 'symbol', source: zoomAlarmSource,
    layout: {
      'icon-image': ['get', 'badge'], 'icon-offset': [19, -17],
      'icon-allow-overlap': true, 'icon-ignore-placement': true,
    },
  });
}

function badgeImage(map: Map, label: string) {
  const id = `zoom-alarm-${label}`;
  if (map.hasImage(id)) return id;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 40;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.beginPath();
  ctx.roundRect(2, 3, 60, 34, 16);
  ctx.fillStyle = '#992035';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ffe0e5';
  ctx.stroke();
  ctx.font = 'bold 20px system-ui';
  ctx.fillStyle = '#fff3f5';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 32, 20);
  map.addImage(id, ctx.getImageData(0, 0, 64, 40), { pixelRatio: 2 });
  return id;
}

const current = new WeakMap<GeoJSONSource, ZoomAlarmCount | null>();
export function syncZoomAlarmLayer(map: Map, summary: ZoomAlarmCount | null) {
  const source = map.getSource<GeoJSONSource>(zoomAlarmSource);
  if (!source || current.get(source) === summary) return;
  current.set(source, summary);
  source.setData({
    type: 'FeatureCollection',
    features: (summary?.regions ?? []).flatMap(region => region.sites.flatMap(site => {
      if (site.count === 0) return [];
      const badge = badgeImage(map, site.count > 99 ? '99+' : String(site.count));
      return badge ? [{ ...site.feature, properties: { badge, count: site.count } }] : [];
    })),
  });
}
