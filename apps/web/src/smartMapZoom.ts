import type { Feature, Point } from 'geojson';
import type { NetworkInfo, NetworkKind } from './data';
import type { Snapshot } from './noc';

export type ZoomBand = 'manual' | 'overview' | 'network' | 'detail';
export const overviewLimit = 12;
export const networkLimit = 16.8;

export function zoomBand(zoom: number, enabled: boolean, picking: boolean): ZoomBand {
  return !enabled || picking ? 'manual' : zoom < overviewLimit ? 'overview' : zoom < networkLimit ? 'network' : 'detail';
}

export function zoomAllows(kind: NetworkKind, band: ZoomBand, isSite = false) {
  if (band === 'manual') return true;
  if (band === 'overview') return isSite || kind === 'backbone';
  if (band === 'network') return isSite || ['backbone', 'fiber', 'cto', 'splice'].includes(kind);
  return kind !== 'customer';
}

export type ZoomAlarmInput = {
  snapshot: Snapshot | null;
  stream: string;
  alarms?: Snapshot['alarms'];
  demoMap?: boolean;
};

export type ZoomAlarmHealth = 'waiting' | 'live' | 'stale' | 'unavailable' | 'demo';
export type ZoomAlarmSite = { id: number; code: string; count: number; feature: Feature<Point, NetworkInfo> };
export type ZoomAlarmRegion = { name: string; count: number; sites: ZoomAlarmSite[] };
export type ZoomAlarmCount = { health: ZoomAlarmHealth; total: number | null; unplaced: number; regions: ZoomAlarmRegion[] };

export function zoomAlarmHealth(input: ZoomAlarmInput | undefined, now: number): ZoomAlarmHealth {
  const frame = input?.snapshot;
  if (input?.demoMap || frame?.zabbix?.mode === 'demo') return 'demo';
  if (input?.stream === 'connecting') return 'waiting';
  if (input?.stream !== 'live' || !frame || !Array.isArray(frame.alarms) || frame.zabbix?.mode !== 'live' ||
      frame.zabbix.state === 'unavailable' || !Number.isFinite(frame.zabbix.last_success)) return 'unavailable';
  const fresh = (at: number, age: number) => Number.isFinite(at) && at <= now + 60 && now - at < age;
  return frame.zabbix.state === 'fresh' && fresh(frame.generated_at, 30) && fresh(frame.zabbix.last_success!, 180)
    ? 'live' : 'stale';
}

export function zoomAlarmCount(input: ZoomAlarmInput | undefined, now: number,
                               nodes: Feature<Point, NetworkInfo>[], showPop: boolean): ZoomAlarmCount {
  const health = zoomAlarmHealth(input, now);
  const frame = input?.snapshot;
  if (!frame || health !== 'live') return { health, total: null, unplaced: 0, regions: [] };
  const index = new Map(frame.sites.map(row => [row.id, row]));
  const groups = new Map<string, ZoomAlarmRegion>();
  const sites = new Map<number, { site: ZoomAlarmSite; region: ZoomAlarmRegion }>();
  for (const feature of showPop ? nodes : []) {
    const key = typeof feature.id === 'string' ? /^site:([1-9]\d*)$/.exec(feature.id) : null;
    if (!key || feature.properties.kind !== 'pop') continue;
    const id = Number(key[1]);
    const documented = index.get(id);
    if (!documented) continue;
    const name = documented.city?.trim() || 'Sem município';
    const regionKey = name.toLocaleLowerCase('pt-BR');
    const region = groups.get(regionKey) ?? { name, count: 0, sites: [] };
    groups.set(regionKey, region);
    const site = { id, code: documented.code, count: 0, feature };
    region.sites.push(site);
    sites.set(id, { site, region });
  }
  const seen = new Set<string>();
  let unplaced = 0;
  for (const alarm of input?.alarms ?? frame.alarms) {
    if (typeof alarm.id !== 'string' || !alarm.id || seen.has(alarm.id)) continue;
    seen.add(alarm.id);
    const entry = alarm.asset_id === null ? undefined : sites.get(frame.asset_sites[alarm.asset_id]);
    if (!entry) unplaced++;
    else { entry.site.count++; entry.region.count++; }
  }
  const regions = [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'));
  for (const region of regions) region.sites.sort((a, b) => b.count - a.count || a.code.localeCompare(b.code, 'pt-BR'));
  return { health, total: seen.size, unplaced, regions };
}
