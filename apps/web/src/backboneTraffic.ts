import type { Feature, FeatureCollection, LineString } from 'geojson';
import type { GeoJSONSource, Map as LibreMap } from 'maplibre-gl';
import type { Inventory } from './inventory';
import type { Snapshot } from './noc';

const UPDATE_DEADLINE_SECONDS = 30;
const MAX_ANIMATED_LINKS = 72;
const PULSE_RATE_MS = 100; // At most ten paint updates per second.
export const backboneTrafficSource = 'noc-backbone-traffic';
const groups = [0, 1, 2] as const;
type TrafficGroup = typeof groups[number];
type TrafficProperties = { link_id: number; group: TrafficGroup; expires_at: number };
type AnimatedLink = Feature<LineString, TrafficProperties>;
export type BackboneTrafficFrame = { mode: 'live' | 'demo'; links: AnimatedLink[] };
export type BackboneTrafficStatus = BackboneTrafficFrame['mode'] | null;

const isFiniteNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const trafficLayer = (group: TrafficGroup) => `noc-backbone-traffic-${group}`;

export function backboneTrafficFrame(snapshot: Snapshot | null, stream: string, geometry: Inventory['backbone']): BackboneTrafficFrame | null {
  if (stream !== 'live' || !snapshot || snapshot.zabbix?.state !== 'fresh') return null;
  const mode = snapshot.zabbix.mode;
  const generated = snapshot.generated_at;
  const now = Date.now() / 1000;
  if ((mode !== 'live' && mode !== 'demo') || !isFiniteNumber(generated) || generated > now + 60
      || generated + UPDATE_DEADLINE_SECONDS <= now || !isFiniteNumber(snapshot.zabbix.last_success)
      || snapshot.zabbix.last_success > now + 60 || snapshot.zabbix.last_success + 180 <= now) return null;
  const geometries = new Map(geometry.map(row => [row.id, row.geometry]));
  const found = snapshot.backbone.flatMap(link => {
    const line = geometries.get(link.id);
    if (!line || line.type !== 'LineString' || line.coordinates.length < 2 ||
        (link.state !== 'online' && link.state !== 'high') || (!link.mapping && mode === 'live') ||
        !isFiniteNumber(link.rx_bps) || !isFiniteNumber(link.tx_bps) || link.rx_bps < 0 || link.tx_bps < 0 ||
        !isFiniteNumber(link.capacity_bps) || link.capacity_bps <= 0 || !isFiniteNumber(link.traffic_expires_at)) return [];
    const expires = Math.min(generated + UPDATE_DEADLINE_SECONDS, link.traffic_expires_at, snapshot.zabbix.last_success! + 180);
    const utilization = Math.max(link.rx_bps, link.tx_bps) / link.capacity_bps;
    if (utilization <= 0 || expires <= now) return [];
    const group: TrafficGroup = utilization >= .8 ? 2 : utilization >= .35 ? 1 : 0;
    const feature: AnimatedLink = {
      type: 'Feature', id: link.id, geometry: line, properties: { link_id: link.id, group, expires_at: expires },
    };
    return [{ feature, utilization }];
  });
  // At scale, prioritize busier recorded links. No animation for zero RX/TX.
  const links = found.sort((a, b) => b.utilization - a.utilization || a.feature.properties.link_id - b.feature.properties.link_id)
    .slice(0, MAX_ANIMATED_LINKS).map(row => row.feature);
  return links.length ? { mode, links } : null;
}

export function installBackboneTraffic(map: LibreMap) {
  map.addSource(backboneTrafficSource, {type:'geojson', data: {type:'FeatureCollection',features:[]}});
  for (const group of groups) map.addLayer({
    id: trafficLayer(group), type:'line', source:backboneTrafficSource,
    filter:['==', ['get','group'], group],
    layout:{'line-cap':'round','line-join':'round'},
    paint:{'line-color': ['#7cecc5','#c0fff4','#ffd273'][group], 'line-width': [3.5,4.5,5.4][group], 'line-opacity':0},
  });
}

export function createBackboneTrafficAnimator(map: LibreMap, onStatus: (mode: BackboneTrafficStatus) => void) {
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame: BackboneTrafficFrame | null = null;
  let active: AnimatedLink[] = [];
  let buckets = new Set<TrafficGroup>();
  let interval: number | undefined;
  let nextExpiry = 0;
  let status: BackboneTrafficStatus = null;
  function changeStatus(mode: BackboneTrafficStatus) {
    if (status === mode) return;
    status = mode;
    onStatus(mode);
  }
  function pause() {
    window.clearInterval(interval);
    interval = undefined;
    for (const group of buckets) {
      if (map.getLayer(trafficLayer(group))) map.setPaintProperty(trafficLayer(group), 'line-opacity', 0);
    }
    changeStatus(null);
  }
  function sync() {
    pause();
    const source = map.getSource<GeoJSONSource>(backboneTrafficSource);
    if (!source) return;
    const now = Date.now() / 1000;
    active = !frame || document.hidden || media.matches ? [] : frame.links.filter(row => row.properties.expires_at > now);
    const features: FeatureCollection<LineString, TrafficProperties> = {type:'FeatureCollection',features:active};
    source.setData(features);
    if (!active.length || !frame) return;
    nextExpiry = active.reduce((next, row) => Math.min(next, row.properties.expires_at), Infinity);
    buckets = new Set(active.map(link => link.properties.group));
    changeStatus(frame.mode);
    tick();
    interval = window.setInterval(tick, PULSE_RATE_MS);
  }
  function tick() {
    if (Date.now() / 1000 >= nextExpiry) { sync(); return; }
    if (!map.getSource(backboneTrafficSource) || document.hidden || media.matches) { pause(); return; }
    // Pulse the entire line simultaneously: no supposed direction A -> Z.
    const phase = performance.now() / 1000;
    for (const group of buckets) {
      const pulse = .5 + .5 * Math.sin(phase * [2.1, 3.5, 5.2][group]);
      map.setPaintProperty(trafficLayer(group), 'line-opacity', [.11, .18, .24][group] + pulse * [.36, .54, .72][group]);
    }
  }
  media.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  return {
    update(next: BackboneTrafficFrame | null) { frame = next; sync(); },
    restore: sync,
    dispose() {
      pause();
      media.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
    },
  };
}
