import type { FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map as MapLibre } from 'maplibre-gl';
import type { Inventory } from './inventory';
import type { WindowRecord } from './MaintenancePanel';
import type { Snapshot, sliceNoc } from './noc';

const id = 'noc-maintenance';
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function inMaintenance(windows: WindowRecord[], { site, olt, pon, link }: {
  site?: number | null; olt?: number; pon?: number; link?: number;
}) {
  return windows.some(window => ({ pop: site, olt, pon, backbone: link })[window.scope] === window.target_id);
}

export function maintenanceFeatures(data: Inventory, snapshot: Snapshot, view: ReturnType<typeof sliceNoc>,
  windows: WindowRecord[], visible: { pop: boolean; cto: boolean; backbone: boolean }): FeatureCollection {
  if (!windows.length) return empty;
  const portsById = new Map(view.ports.map(port => [port.id, port]));
  const oltsById = new Map(view.olts.map(olt => [olt.id, olt]));
  const markedOlts = new Set<number>();
  const ctos = new Set<number>();
  const sites = new Set(windows.filter(row => row.scope === 'pop').map(row => row.target_id));
  const links = new Set(windows.filter(row => row.scope === 'backbone').map(row => row.target_id));
  for (const window of windows) {
    const olt = window.scope === 'olt' ? oltsById.get(window.target_id)?.id :
      window.scope === 'pon' ? portsById.get(window.target_id)?.olt_id : null;
    if (olt != null) markedOlts.add(olt);
  }
  for (const row of view.localizations) {
    const port = portsById.get(row.pon_id);
    if (port?.olt_id !== row.olt_id ||
        !inMaintenance(windows, { site: oltsById.get(row.olt_id)?.site_id, olt: row.olt_id, pon: row.pon_id })) continue;
    if (row.impact?.active || ['candidate','ambiguous'].includes(row.outcome)) row.affected_cto_ids.forEach(id => ctos.add(id));
  }
  const visibleLinks = new Set(view.backbone.map(link => link.id));
  return { type: 'FeatureCollection', features: [
    ...data.sites.filter(row => row.geometry && visible.pop && view.sites.has(row.id) && sites.has(row.id)).map(row =>
      ({ type: 'Feature' as const, geometry: row.geometry!, properties: { scope: 'pop' } })),
    ...data.assets.filter(row => row.geometry && ((visible.pop && row.kind === 'olt' && markedOlts.has(row.id)) ||
       (visible.cto && row.kind === 'cto' && ctos.has(row.id) && snapshot.scope_assets[row.id]?.some(port => portsById.has(port))))).map(row =>
      ({ type: 'Feature' as const, geometry: row.geometry!, properties: { scope: row.kind } })),
    ...data.backbone.filter(row => visible.backbone && visibleLinks.has(row.id) && links.has(row.id)).map(row =>
      ({ type: 'Feature' as const, geometry: row.geometry!, properties: { scope: 'backbone' } })),
  ] };
}

export function installMaintenance(map: MapLibre) {
  if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty });
  if (!map.getLayer(id + '-point')) map.addLayer({
    id: id + '-point', type: 'circle', source: id, filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': 16, 'circle-color': '#ffd270', 'circle-opacity': 0.12,
      'circle-stroke-width': 3, 'circle-stroke-color': '#ffd270' },
  }, map.getLayer('noc-pop-site') ? 'noc-pop-site' : undefined);
  if (!map.getLayer(id + '-line')) map.addLayer({
    id: id + '-line', type: 'line', source: id, filter: ['==', ['geometry-type'], 'LineString'],
    paint: { 'line-color': '#ffd270', 'line-width': 5, 'line-dasharray': [1, 2] },
  });
}

export function syncMaintenance(map: MapLibre, data?: FeatureCollection | null) {
  (map.getSource(id) as GeoJSONSource | undefined)?.setData(data ?? empty);
}
