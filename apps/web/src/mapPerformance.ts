import type { Feature, LineString, Point } from 'geojson';
import type { GeoJSONSourceDiff } from 'maplibre-gl';
import type { NetworkInfo } from './data';

export const detailedMapZoom = 17;
export const denseMapThreshold = 5000;
type Node = Feature<Point, NetworkInfo>;
type NetworkFeature = Feature<Point | LineString, NetworkInfo>;
export interface Viewport { west: number; south: number; east: number; north: number }

const cellSize = 0.01;
const indexCache = new WeakMap<readonly Node[], Map<string, Node[]>>();
const cell = (value: number) => Math.floor(value / cellSize);
const cellKey = (x: number, y: number) => `${x},${y}`;

function index(nodes: readonly Node[]) {
  const cached = indexCache.get(nodes);
  if (cached) return cached;
  const cells = new Map<string, Node[]>();
  for (const node of nodes) {
    const [lon, lat] = node.geometry.coordinates;
    const key = cellKey(cell(lon), cell(lat));
    const bucket = cells.get(key);
    if (bucket) bucket.push(node);
    else cells.set(key, [node]);
  }
  indexCache.set(nodes, cells);
  return cells;
}

export function paddedViewport(bounds: Viewport): Viewport {
  const dx = (bounds.east - bounds.west) * 0.35, dy = (bounds.north - bounds.south) * 0.35;
  return { west: bounds.west - dx, east: bounds.east + dx, south: bounds.south - dy, north: bounds.north + dy };
}

export function containsViewport(outer: Viewport, inner: Viewport) {
  return outer.west <= inner.west && outer.east >= inner.east && outer.south <= inner.south && outer.north >= inner.north;
}

/** Spatially reduce the visible marker source, without cutting geometries or changing inventory. */
export function nodesInViewport(nodes: Node[], bounds: Viewport | null): Node[] {
  if (!bounds || nodes.length < denseMapThreshold) return nodes;
  const { west, east, north, south } = bounds;
  if (![west, east, north, south].every(Number.isFinite) || east < west || north < south) return nodes;
  // At the date line/world copies, use the full collection rather than accidentally masking a world.
  if (west < -180 || east > 180 || south < -90 || north > 90) return nodes;
  const xmin = cell(west), xmax = cell(east), ymin = cell(south), ymax = cell(north);
  if ((xmax - xmin + 1) * (ymax - ymin + 1) > 2500) return nodes;
  const inside: Node[] = [];
  const cells = index(nodes);
  for (let x = xmin; x <= xmax; x++) for (let y = ymin; y <= ymax; y++) {
    for (const node of cells.get(cellKey(x, y)) ?? []) {
      const [lon, lat] = node.geometry.coordinates;
      if (lon >= west && lon <= east && lat >= south && lat <= north) inside.push(node);
    }
  }
  return inside;
}

function geometryChanged(a: NetworkFeature, b: NetworkFeature): boolean {
  if (a.geometry === b.geometry) return false;
  return a.geometry.type !== b.geometry.type ||
    JSON.stringify(a.geometry.coordinates) !== JSON.stringify(b.geometry.coordinates);
}

/** No-op for equal source data; use addition/removal/property diffs for sparse changes. */
export function networkDiff(previous: NetworkFeature[], next: NetworkFeature[]): GeoJSONSourceDiff | null {
  const before = new Map(previous.map(feature => [feature.id, feature]));
  const after = new Map(next.map(feature => [feature.id, feature]));
  if (before.has(undefined) || after.has(undefined) || before.size !== previous.length || after.size !== next.length) return null;
  const add: NonNullable<GeoJSONSourceDiff['add']> = [];
  const remove: NonNullable<GeoJSONSourceDiff['remove']> = [];
  const update: NonNullable<GeoJSONSourceDiff['update']> = [];
  for (const id of before.keys()) if (!after.has(id)) remove.push(id!);
  const sparseLimit = Math.max(16, Math.ceil(Math.max(previous.length, next.length) / 3));
  for (const [id, feature] of after) {
    const old = before.get(id);
    if (!old) add.push(feature);
    else if (old !== feature) {
      const previousProps = old.properties, props = feature.properties;
      const removeProperties = Object.keys(previousProps).filter(key => !(key in props));
      const addOrUpdateProperties = Object.entries(props).filter(([key, value]) =>
        previousProps[key as keyof NetworkInfo] !== value).map(([key, value]) => ({ key, value }));
      const newGeometry = geometryChanged(old, feature) ? feature.geometry : undefined;
      if (newGeometry || addOrUpdateProperties.length || removeProperties.length) {
        update.push({ id: id!, newGeometry, addOrUpdateProperties, removeProperties });
      }
    }
    if (add.length + remove.length + update.length > sparseLimit) return null;
  }
  return { add, remove, update };
}

const scopeKeys = ['sites', 'assets', 'customers', 'cables', 'backbone'] as const;
export type NetworkScope = Record<typeof scopeKeys[number], ReadonlySet<number>>;

export function stableNetworkScope(previous: NetworkScope | null, next: NetworkScope | null): NetworkScope | null {
  if (!previous || !next) return next;
  for (const key of scopeKeys) {
    const before = previous[key], after = next[key];
    if (before === after) continue;
    if (before.size !== after.size) return next;
    for (const id of after) if (!before.has(id)) return next;
  }
  return previous;
}
