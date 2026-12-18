import { paintHardwareSprite } from './hardwareMapSymbols';
import { isOpticalMarkerKind, markerColors, markerHousingColor, markerSprite, opticalMarkerKinds, paintOpticalMarker, type MarkerColor } from './assetMapSymbols';
import { defaultCableMapColor } from './cableMapColors';
import type { Feature, FeatureCollection, Geometry, LineString, Point } from 'geojson';
import type { ExpressionSpecification, GeoJSONSource, Map } from 'maplibre-gl';
import {
  assets, categories, connections, featureCollection, type Coordinate, type NetworkInfo, type NetworkKind, type PointKind,
} from './data';
import { networkDiff, nodesInViewport, type Viewport } from './mapPerformance';
import type { MapState } from './noc';
import type { networkFrom } from './inventory';
import { installBackboneTraffic } from './backboneTraffic';
import { mountRuptureLayers } from './ruptureLayers';
import { zoomAllows, type ZoomBand } from './smartMapZoom';

export interface ImportLayer {
  id: string;
  name: string;
  data: FeatureCollection;
  visible: boolean;
}

export interface Path {
  id: string;
  kind: 'route' | 'measure';
  points: Coordinate[];
  cableEdit?: boolean;
  selected?: number;
}

export interface MapLayers {
  visible: Record<NetworkKind, boolean>;
  clustering: boolean;
  imports: ImportLayer[];
  paths: Path[];
  draft: Path | null;
  searchPoint: Coordinate | null;
  network?: ReturnType<typeof networkFrom>;
  networkStatus?: ReadonlyMap<number, MapState>;
  trace: FeatureCollection | null;
  suspects?: FeatureCollection | null;
}

const nodes = 'noc-nodes';
const markerLayer = 'noc-marker';
const popSiteLayer = 'noc-pop-site';
const isPopSite: ExpressionSpecification = ['all', ['==', ['get', 'kind'], 'pop'], ['!', ['has', 'marker_icon']]];
const groupLayer = 'noc-group';
const fiberCountLayer = 'noc-fiber-count';
const importColor: ExpressionSpecification = ['match', ['get', 'preview_status'], 'ready', '#62daa8', 'duplicate', '#f2c460', 'pending', '#ff9d52', 'rejected', '#ff8197', '#70adff'];
export const selectableLayers = [popSiteLayer, markerLayer, 'noc-connection', 'noc-import-point', 'noc-import-line', 'noc-import-fill',
  'noc-geogrid-point', 'noc-geogrid-line'];
export const clusterLayer = groupLayer;
export const clusterSource = nodes;

function canvasIcon(map: Map, id: string, paint: (ctx: CanvasRenderingContext2D) => void): void {
  if (map.hasImage(id)) return;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 80;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(2, 2);
  paint(ctx);
  map.addImage(id, ctx.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: 2 });
}

function paintAsset(ctx: CanvasRenderingContext2D, kind: PointKind, color: string): void {
  ctx.translate(20, 20);
  ctx.fillStyle = color + '25';
  ctx.beginPath();
  ctx.arc(0, 0, 19, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(-13, -13, 26, 26, 7);
  ctx.fillStyle = '#0c1b26';
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (kind === 'pop') {
    // A building silhouette for the site; equipment has its own sprites.
    ctx.lineJoin = 'round';
    ctx.moveTo(-9, -1);
    ctx.lineTo(0, -8.5);
    ctx.lineTo(9, -1);
    ctx.moveTo(-6.8, -2.6);
    ctx.lineTo(-6.8, 7.8);
    ctx.lineTo(6.8, 7.8);
    ctx.lineTo(6.8, -2.6);
    ctx.moveTo(-2.4, 7.8);
    ctx.lineTo(-2.4, 2);
    ctx.lineTo(2.4, 2);
    ctx.lineTo(2.4, 7.8);
  } else if (kind === 'splitter') {
    ctx.moveTo(0, -6); ctx.lineTo(0, -1); ctx.lineTo(-5, 4);
    ctx.moveTo(0, -1); ctx.lineTo(5, 4);
    ctx.moveTo(0, -1); ctx.lineTo(0, 6);
  } else if (kind === 'pole') {
    ctx.moveTo(0, -7); ctx.lineTo(0, 7);
    ctx.moveTo(-6, -5); ctx.lineTo(6, -5);
    ctx.moveTo(-3, -5); ctx.lineTo(-3, -2);
    ctx.moveTo(3, -5); ctx.lineTo(3, -2);
  } else if (kind === 'splice') {
    ctx.moveTo(-7, 0); ctx.lineTo(7, 0);
    ctx.moveTo(-3, -4); ctx.lineTo(3, 4);
    ctx.moveTo(-3, 4); ctx.lineTo(3, -4);
  } else {
    ctx.arc(0, -4, 2.8, 0, Math.PI * 2);
    ctx.moveTo(-6, 6);
    ctx.quadraticCurveTo(-5, 0, 0, 0);
    ctx.quadraticCurveTo(5, 0, 6, 6);
  }
  ctx.stroke();
}

function registerIcons(map: Map): void {
  for (const { id, color } of categories) {
    if (id !== 'fiber' && id !== 'backbone' && !isOpticalMarkerKind(id)) {
      canvasIcon(map, id, (ctx) => paintAsset(ctx, id, color));
    }
  }
  for (const kind of opticalMarkerKinds) {
    canvasIcon(map, kind, ctx => paintOpticalMarker(ctx, kind, markerHousingColor(kind)));
    for (const color of Object.keys(markerColors) as MarkerColor[]) {
      canvasIcon(map, markerSprite(kind, color), ctx => paintOpticalMarker(ctx, kind, markerHousingColor(kind, color)));
    }
  }
  const counts = Array.from({ length: 98 }, (_, index) => String(index + 2));
  for (const count of [...counts, '99+']) {
    canvasIcon(map, `cluster-${count}`, (ctx) => {
      ctx.font = count === '99+' ? 'bold 11px system-ui' : 'bold 13px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#aff6ff';
      ctx.fillText(count, 20, 20);
    });
  }
}

export function installLayers(map: Map, clustering: boolean): void {
  registerIcons(map);
  map.addSource('noc-links', { type: 'geojson', data: featureCollection([]) });
  map.addSource(nodes, {
    type: 'geojson', data: featureCollection([]), cluster: clustering, clusterMaxZoom: 16, clusterRadius: 38,
    clusterProperties: {
      noc_state: ['max', ['match', ['get', 'operational_status'], 'offline', 6, 'affected', 5, 'high', 4, 'stale', 3, 'unavailable', 2, 'online', 1, 0]],
    },
  });
  for (const id of ['noc-imports', 'noc-paths', 'noc-search', 'noc-trace', 'noc-suspects']) {
    map.addSource(id, { type: 'geojson', data: featureCollection([]) });
  }
  map.addLayer({
    id: 'noc-link-aura', type: 'line', source: 'noc-links',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['match', ['get', 'kind'], 'backbone', '#a98aff', ['to-color', ['get', 'map_color'], defaultCableMapColor]], 'line-width': 10, 'line-opacity': 0.14, 'line-blur': 4 },
  });
  map.addLayer({
    id: 'noc-backbone-dash', type: 'line', source: 'noc-links', filter: ['==', ['get', 'kind'], 'backbone'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-width': 3, 'line-color': ['match', ['get', 'operational_status'], 'online', '#71e4ab', 'high', '#ff974e', 'stale', '#ffd075', 'unavailable', '#a7b5c8', '#b69aff'], 'line-dasharray': [2.2, 1.5] },
  });
  installBackboneTraffic(map);
  map.addLayer({
    id: 'noc-fiber-outline', type: 'line', source: 'noc-links', filter: ['==', ['get', 'kind'], 'fiber'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-width': 5.8, 'line-color': '#162435', 'line-opacity': 0.8 },
  });
  map.addLayer({
    id: 'noc-connection', type: 'line', source: 'noc-links',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-width': ['match', ['get', 'kind'], 'backbone', 9, 3.2],
      'line-color': ['match', ['get', 'kind'], 'backbone', 'rgba(0,0,0,0)', ['to-color', ['get', 'map_color'], defaultCableMapColor]],
    },
  });
  map.addLayer({
    id: fiberCountLayer, type: 'symbol', source: 'noc-links', minzoom: 16,
    filter: ['all', ['==', ['get', 'kind'], 'fiber'], ['has', 'registered_fibers'],
      ['>=', ['get', 'registered_fibers'], 1], ['<=', ['get', 'registered_fibers'], 144]],
    layout: {
      visibility: 'none', 'symbol-placement': 'line-center', 'icon-rotation-alignment': 'viewport',
      'icon-image': ['concat', 'registered-fo-', ['to-string', ['get', 'registered_fibers']]],
    },
  });
  map.addLayer({ id: 'noc-import-fill', type: 'fill', source: 'noc-imports', filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': '#55a6ff', 'fill-opacity': 0.21 } });
  map.addLayer({ id: 'noc-import-line', type: 'line', source: 'noc-imports',
    filter: ['all', ['!=', ['geometry-type'], 'Point'], ['!', ['has', 'preview_status']], ['!', ['has', 'engineering_simulation']], ['!', ['has', 'engineering_marker']], ['!', ['has', 'split_selection']]],
    paint: { 'line-color': '#70adff', 'line-width': 3 } });
  map.addLayer({ id: 'noc-import-point', type: 'circle', source: 'noc-imports',
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['!', ['has', 'preview_status']], ['!', ['has', 'engineering_simulation']], ['!', ['has', 'engineering_marker']], ['!', ['has', 'split_selection']]],
    paint: { 'circle-color': '#70adff', 'circle-radius': 7, 'circle-stroke-width': 2, 'circle-stroke-color': '#102338' } });
  map.addLayer({ id: 'noc-engineering-line', type: 'line', source: 'noc-imports',
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['has', 'engineering_simulation']],
    paint: { 'line-color': '#b590ff', 'line-width': 7, 'line-dasharray': [2, 2], 'line-opacity': .9 } });
  map.addLayer({ id: 'noc-engineering-point', type: 'circle', source: 'noc-imports',
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['has', 'engineering_simulation']],
    paint: { 'circle-color': '#b590ff', 'circle-opacity': .35, 'circle-radius': 14, 'circle-stroke-width': 3, 'circle-stroke-color': '#b590ff' } });
  map.addLayer({ id: 'noc-split-selection-line', type: 'line', source: 'noc-imports',
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get','split_selection'], true]],
    layout: {'line-cap':'round','line-join':'round'},
    paint: {'line-color':'#95eaf4','line-width':7,'line-opacity':.9,'line-dasharray':[1.8,1]} });
  map.addLayer({ id: 'noc-split-selection-point', type: 'circle', source: 'noc-imports',
    filter: ['all', ['==', ['geometry-type'],'Point'], ['==', ['get','split_selection'], true]],
    paint: {'circle-color':'#0e4655','circle-radius':20, 'circle-opacity':.15,'circle-stroke-width':3,'circle-stroke-color':'#95eaf4'} });
  map.addLayer({ id: 'noc-engineering-marker', type: 'circle', source: 'noc-imports',
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['has', 'engineering_marker']],
    paint: { 'circle-color': '#ffcc74', 'circle-opacity': .85, 'circle-radius': 10, 'circle-stroke-width': 3, 'circle-stroke-color': '#402a15' } });
  map.addLayer({
    id: groupLayer, type: 'circle', source: nodes, filter: ['has', 'point_count'],
    paint: { 'circle-color': '#164153', 'circle-radius': ['step', ['get', 'point_count'], 15, 5, 19],
      'circle-stroke-width': 2, 'circle-stroke-color': ['match', ['get', 'noc_state'], 6, '#ff8393', 5, '#ffab6e', 4, '#ff974e', 3, '#ffd075', 2, '#a7b5c8', 1, '#71e4ab', '#50c6de'] },
  });
  map.addLayer({
    id: 'noc-group-count', type: 'symbol', source: nodes, filter: ['has', 'point_count'],
    layout: {
      'icon-image': ['case', ['>', ['get', 'point_count'], 99], 'cluster-99+', ['concat', 'cluster-', ['to-string', ['get', 'point_count']]]],
      'icon-allow-overlap': true, 'icon-ignore-placement': true,
    },
  });
  map.addLayer({
    id: markerLayer, type: 'symbol', source: nodes, filter: ['all', ['!', ['has', 'point_count']], ['!', isPopSite]],
    layout: { 'icon-image': ['coalesce', ['get', 'marker_icon'], ['get', 'kind']],
      'icon-offset': ['match', ['get', 'marker_offset'], 'left', ['literal', [-28, 0]], 'right', ['literal', [28, 0]], ['literal', [0, 0]]],
      'icon-allow-overlap': true, 'icon-ignore-placement': true },
  });
  // Imported devices can share the POP coordinates; the site must stay visible and clickable.
  map.addLayer({
    id: popSiteLayer, type: 'symbol', source: nodes, filter: ['all', ['!', ['has', 'point_count']], isPopSite],
    layout: { 'icon-image': 'pop', 'icon-allow-overlap': true, 'icon-ignore-placement': true },
  });
  map.addLayer({
    id: 'noc-operational-status', type: 'circle', source: nodes,
    filter: ['all', ['!', ['has', 'point_count']], ['has', 'operational_status']],
    paint: {
      'circle-radius': 4, 'circle-translate': [11, -11], 'circle-stroke-width': 1.5, 'circle-stroke-color': '#0f1924',
      'circle-color': ['match', ['get', 'operational_status'], 'online', '#71e4ab', 'offline', '#ff8393', 'affected', '#ffab6e', 'stale', '#ffd075', '#a7b5c8'],
    },
  });
  map.addLayer({ id: 'noc-path-line', type: 'line', source: 'noc-paths', filter: ['==', ['geometry-type'], 'LineString'],
    paint: { 'line-color': ['match', ['get', 'kind'], 'measure', '#f9cc74', '#6aa9ff'], 'line-width': 3, 'line-dasharray': [2, 1] } });
  map.addLayer({ id: 'noc-path-point', type: 'circle', source: 'noc-paths', filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-color': ['match', ['get', 'kind'], 'measure', '#f9cc74', '#6aa9ff'], 'circle-radius': 4,
      'circle-stroke-color': '#0c1722', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'noc-cable-vertices', type: 'circle', source: 'noc-paths', filter: ['has', 'cable_vertex'],
    paint: { 'circle-radius': ['case', ['==', ['get', 'selected'], true], 9, 6],
      'circle-color': ['case', ['==', ['get', 'selected'], true], '#ffe790', '#7be7f5'],
      'circle-stroke-color': '#101e2a', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'noc-search-point', type: 'circle', source: 'noc-search',
    paint: { 'circle-color': '#68b3ff', 'circle-radius': 6, 'circle-stroke-width': 3, 'circle-stroke-color': '#eef7ff',
      'circle-translate': [0, -26] } });
  map.addLayer({ id: 'noc-suspect-line', type: 'line', source: 'noc-suspects', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['has', 'rupture_kind']]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['case', ['==', ['get', 'archived_incident'], true], '#78bdaf', '#ff9350'], 'line-width': 7, 'line-dasharray': [1.6, .85] } });
  map.addLayer({ id: 'noc-suspect-cohort', type: 'circle', source: 'noc-suspects',
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'geo_kind'], 'cto'], ['has', 'geo_status']],
    paint: { 'circle-radius': 13,
      'circle-color': ['match', ['get', 'geo_status'], 'affected', '#ff9350', 'mixed', '#f9cc74', 'potential', '#9faac2', '#ff9350'],
      'circle-opacity': .38, 'circle-stroke-width': 2, 'circle-stroke-color': ['match', ['get', 'geo_status'], 'affected', '#ff9350', 'mixed', '#f9cc74', 'potential', '#9faac2', '#ff9350'] } });
  mountRuptureLayers(map);
  map.addLayer({ id: 'noc-trace-outline', type: 'line', source: 'noc-trace',
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'capacity_outline'], true]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['case', ['has', 'trace_seed'], '#66eef2', '#ffe791'],
      'line-gap-width': 6, 'line-width': ['case', ['has', 'trace_seed'], 3, 2], 'line-opacity': .95 } });
  map.addLayer({ id: 'noc-trace-color', type: 'line', source: 'noc-trace',
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['has', 'trace_capacity_color']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'trace_capacity_color'], 'line-width': 5 } });
  map.addLayer({ id: 'noc-trace-line', type: 'line', source: 'noc-trace',
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['has', 'capacity_outline']]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['case', ['has', 'trace_seed'], '#66eef2', '#ffe791'],
      'line-width': ['case', ['has', 'trace_seed'], 6, 4], 'line-opacity': 0.96 } });
  map.addLayer({ id: 'noc-trace-node', type: 'circle', source: 'noc-trace',
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'kind'], 'trace-gap']],
    paint: { 'circle-radius': 10, 'circle-color': '#152230', 'circle-opacity': 0.25, 'circle-stroke-width': 2,
      'circle-stroke-color': ['case', ['==', ['get', 'kind'], 'customer'], '#f5a0bf', '#ffe791'] } });
  map.addLayer({ id: 'noc-trace-gap', type: 'circle', source: 'noc-trace', filter: ['==', ['get', 'kind'], 'trace-gap'],
    paint: { 'circle-radius': 8, 'circle-color': '#f89b54', 'circle-stroke-color': '#182334', 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'noc-geogrid-line', type: 'line', source: 'noc-imports',
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['has', 'preview_status']],
    paint: { 'line-color': importColor, 'line-width': 4 } });
  map.addLayer({ id: 'noc-geogrid-point', type: 'circle', source: 'noc-imports',
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['has', 'preview_status']],
    paint: { 'circle-color': importColor, 'circle-radius': 8, 'circle-stroke-width': 2, 'circle-stroke-color': '#102338' } });
}

function updateSource(map: Map, id: string, data: FeatureCollection): void {
  map.getSource<GeoJSONSource>(id)?.setData(data);
}

type Node = Feature<Point, NetworkInfo>;
type Line = Feature<LineString, NetworkInfo>;
const rendered = new WeakMap<GeoJSONSource, (Node | Line)[]>();
const countSprites = new WeakMap<Map, { lines: Line[]; visibility: 'visible' | 'none' }>();
function syncFiberCountLayer(map: Map, lines: Line[], show: boolean) {
  if (!map.getLayer(fiberCountLayer)) return;
  const visibility = show ? 'visible' : 'none';
  const last = countSprites.get(map);
  // A replacement style declares its own visibility and drops the sprites.
  const actual = map.getLayoutProperty(fiberCountLayer, 'visibility');
  if (last?.lines === lines && last.visibility === visibility && actual === visibility) return;
  if (show) {
    const counts = new Set(lines.flatMap(({ properties }) => {
      const count = properties.registered_fibers;
      return Number.isInteger(count) && count! > 0 && count! <= 144 ? [count!] : [];
    }));
    for (const count of counts) canvasIcon(map, `registered-fo-${count}`, ctx => {
      ctx.beginPath();
      ctx.roundRect(1, 11, 38, 18, 5);
      ctx.fillStyle = '#12243b';
      ctx.fill();
      ctx.strokeStyle = '#96e7ee';
      ctx.stroke();
      ctx.font = 'bold 9px system-ui';
      ctx.fillStyle = '#effbff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${count} FO`, 20, 20);
    });
  }
  if (actual !== visibility) map.setLayoutProperty(fiberCountLayer, 'visibility', visibility);
  countSprites.set(map, { lines, visibility });
}
const lineVisibility = new WeakMap<GeoJSONSource, { lines: Line[]; fiber: boolean; backbone: boolean }>();

export function updateNetworkSource(source: GeoJSONSource, features: (Node | Line)[]): void {
  const previous = rendered.get(source);
  if (previous === features) return;
  const diff = previous ? networkDiff(previous, features) : null;
  if (!diff) source.setData({ type: 'FeatureCollection', features });
  else if (diff.add?.length || diff.remove?.length || diff.update?.length) source.updateData(diff);
  rendered.set(source, features);
}

export function syncNetwork(map: Map, visible: MapLayers['visible'], network?: MapLayers['network'],
                            viewport: Viewport | null = null, status?: MapLayers['networkStatus'], band: ZoomBand = 'manual'): void {
  const lines = network?.lines ?? connections;
  const linkSource = map.getSource<GeoJSONSource>('noc-links');
  if (linkSource) {
    const fiber = visible.fiber && zoomAllows('fiber', band);
    const backbone = visible.backbone;
    const last = lineVisibility.get(linkSource);
    if (!last || last.lines !== lines || last.fiber !== fiber || last.backbone !== backbone) {
      updateNetworkSource(linkSource, lines.filter(({ properties }) => properties.kind === 'backbone' ? backbone : properties.kind === 'fiber' && fiber));
      lineVisibility.set(linkSource, { lines, fiber, backbone });
    }
  }
  syncFiberCountLayer(map, lines, band === 'detail' && visible.fiber);
  const nodeSource = map.getSource<GeoJSONSource>(nodes);
  if (!nodeSource) return;
  const sprites = new Set<string>();
  const visibleNodes = nodesInViewport(network?.nodes ?? assets, viewport).flatMap(feature => {
    const { properties } = feature;
    const site = properties.kind === 'pop' && properties.asset_id == null && !properties.marker_icon;
    if (!visible[properties.kind] || !zoomAllows(properties.kind, band, site)) return [];
    if (properties.marker_icon?.startsWith('hw:')) sprites.add(properties.marker_icon);
    const next = properties.asset_id == null ? undefined : status?.get(properties.asset_id);
    return [next && next !== properties.operational_status
      ? { ...feature, properties: { ...properties, operational_status: next } } : feature];
  });
  for (const sprite of sprites) canvasIcon(map, sprite, ctx => paintHardwareSprite(ctx, sprite));
  updateNetworkSource(nodeSource, visibleNodes);
}

export function syncImports(map: Map, imports: ImportLayer[]): void {
  const features = imports.filter(({ visible }) => visible).flatMap(({ data, name, id }) =>
    data.features.map(({ geometry, properties }): Feature => ({
      type: 'Feature', geometry,
      properties: { name: typeof properties?.name === 'string' ? properties.name : name, detail: name,
        ...(id === 'geogrid-preview' || id === 'geogrid-pending' ? { preview_status: properties?.preview_status } : {}),
        ...(id === 'engineering-simulation' ? { engineering_simulation: true } : {}),
        ...(id === 'engineering-marker' ? { engineering_marker: true } : {}) },
    })));
  updateSource(map, 'noc-imports', { type: 'FeatureCollection', features });
}

export function syncPaths(map: Map, paths: Path[], draft: Path | null): void {
  const features = (draft ? [...paths, draft] : paths).flatMap(({ points, kind, cableEdit, selected }) => {
    const features: Feature<Geometry>[] = points.map((coordinates, index) => ({
      type: 'Feature', properties: { kind, ...(cableEdit ? { cable_vertex: index, selected: selected === index } : {}) }, geometry: { type: 'Point', coordinates },
    }));
    if (points.length > 1) {
      features.unshift({ type: 'Feature', properties: { kind }, geometry: { type: 'LineString', coordinates: points } });
    }
    return features;
  });
  updateSource(map, 'noc-paths', { type: 'FeatureCollection', features });
}

export function syncSearch(map: Map, coordinate: Coordinate | null): void {
  const features: Feature<Point>[] = coordinate
    ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: coordinate } }]
    : [];
  updateSource(map, 'noc-search', featureCollection(features));
}

export function syncTrace(map: Map, trace: FeatureCollection | null): void {
  updateSource(map, 'noc-trace', trace ?? featureCollection([]));
}

export function syncSuspects(map: Map, suspects: FeatureCollection | null | undefined): void {
  updateSource(map, 'noc-suspects', suspects ?? featureCollection([]));
}
