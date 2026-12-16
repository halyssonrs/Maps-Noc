import type { Inventory } from './inventory';
import { topologyTraffic } from './logicalTopologyModel';
import type { Snapshot } from './noc';

export const startCards = ['pops', 'pons', 'backbone', 'incidents', 'capacity'] as const;
export type StartCard = typeof startCards[number];
export type StartLayout = 'grid' | 'stack';
export type StartPreferences = { order: StartCard[]; hidden: StartCard[]; layout: StartLayout };
const prefsKey = 'soul.maps.startDashboard.v1';
const startupKey = 'soul.maps.startDashboard.open.v1';
const isCard = (value: unknown): value is StartCard => startCards.some(key => key === value);
const cardList = (value: unknown) => Array.isArray(value) ? [...new Set(value.filter(isCard))] : [];
export function parseStartPreferences(value: unknown): StartPreferences {
  const record = typeof value === 'object' && value ? value as Record<string, unknown> : {};
  const order = cardList(record.order);
  const hidden = cardList(record.hidden);
  return {
    order: [...order, ...startCards.filter(card => !order.includes(card))],
    hidden: hidden.length === startCards.length ? [] : hidden,
    layout: record.layout === 'stack' ? 'stack' : 'grid',
  };
}
export function readStartPreferences() {
  try { return parseStartPreferences(JSON.parse(localStorage.getItem(prefsKey) ?? '{}')); }
  catch { return parseStartPreferences(null); }
}
export function writeStartPreferences(value: StartPreferences) {
  try { localStorage.setItem(prefsKey, JSON.stringify(value)); } catch { /* storage can be disabled */ }
}
export function readStartDashboardPreference() {
  try { return localStorage.getItem(startupKey) === 'true'; } catch { return false; }
}
export function writeStartDashboardPreference(enabled: boolean) {
  try { localStorage.setItem(startupKey, String(enabled)); } catch { /* storage can be disabled */ }
}

const validCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export type DashboardState = 'online' | 'offline' | 'affected' | 'unknown';
export function dashboardState(value: unknown): DashboardState {
  return value === 'online' || value === 'offline' || value === 'affected' ? value : 'unknown';
}
export function dashboardInventory(inventory: Inventory | null, snapshot: Snapshot | null) {
  const sites = new Map(inventory?.sites.map(site => [site.id, { id: site.id, code: site.code, name: site.name }]));
  const assets = new Map(inventory?.assets.filter(asset => asset.kind === 'olt' || asset.kind === 'cto')
    .map(asset => [asset.id, asset]));
  const ports = new Map(inventory?.ports.filter(port => port.kind === 'pon' && assets.get(port.asset_id)?.kind === 'olt')
    .map(port => [port.id, port]));
  const pons = [...ports.values()].map(port => {
    const olt = assets.get(port.asset_id)!;
    return { id: port.id, label: port.label, oltId: olt.id, oltCode: olt.code, siteId: olt.site_id };
  });
  const capacity = [...new Map(inventory?.ctos.map(row => [row.id, row])).values()].flatMap(row => {
    const cto = assets.get(row.id);
    if (cto?.kind !== 'cto' || !validCount(row.occupied)) return [];
    // Never treat registered/known ports as physical capacity if the latter is unknown.
    const total = validCount(row.capacity) && row.capacity > 0 ? row.capacity : null;
    return [{ id: cto.id, code: cto.code, siteId: cto.site_id, total, occupied: row.occupied,
      ratio: total !== null ? row.occupied / total : null }];
  });
  const links = new Map(inventory?.backbone.map(link => [link.id, link]));
  const mappedIncidents = (snapshot?.incidents ?? []).flatMap(row => {
    const olt = assets.get(row.olt_id);
    const pon = ports.get(row.pon_id);
    if (row.mode !== 'live' || row.resolved_at !== null || olt?.kind !== 'olt'
      || !pon || pon.asset_id !== olt.id || !Number.isFinite(row.opened_at) || row.opened_at < 0 || row.opened_at > 8.64e12) return [];
    return [{ id: row.id, ponId: pon.id, label: `${olt.code} / ${pon.label}`, siteId: olt.site_id, openedAt: row.opened_at }];
  });
  return { sites, assets, pons, capacity, links, mappedIncidents };
}

export function dashboardLive(model: ReturnType<typeof dashboardInventory>, live: Snapshot | null, now: number) {
  const sampledPons = new Map(live?.ports.map(port => [port.id, port]));
  const pons = model.pons.map(pon => {
    const sample = sampledPons.get(pon.id);
    return { ...pon, state: sample?.olt_id === pon.oltId ? dashboardState(sample.state) : 'unknown' as const };
  });
  const ponCounts = { online: 0, offline: 0, affected: 0, unknown: 0 };
  const sites = new Map([...model.sites.values()].map(site => [site.id, { ...site, observed: 0, affected: 0, unknown: 0, online: 0 }]));
  for (const pon of pons) {
    ponCounts[pon.state]++;
    if (pon.siteId === null) continue;
    const site = sites.get(pon.siteId);
    if (!site) continue;
    if (pon.state === 'unknown') site.unknown++;
    else {
      site.observed++;
      if (pon.state === 'online') site.online++;
      else site.affected++;
    }
  }
  // OLT health is independent evidence; classify only when its POP matches the inventory.
  for (const olt of live?.olts ?? []) {
    if (olt.site_id === null || model.assets.get(olt.id)?.kind !== 'olt'
      || model.assets.get(olt.id)?.site_id !== olt.site_id || olt.state !== 'offline') continue;
    const site = sites.get(olt.site_id);
    if (site) site.affected++;
  }
  const links = live ? [...new Map(live.backbone.map(link => [link.id, link])).values()].flatMap(link => {
    const known = model.links.get(link.id);
    const sample = topologyTraffic(link, now);
    return known && sample && link.capacity_bps === known.capacity_bps ? [{
      ...sample, id: link.id, code: known.code, sites: [link.site_a, link.site_z].filter((id): id is number => id != null && model.sites.has(id)),
    }] : [];
  }).sort((a, b) => b.load - a.load || a.id - b.id) : [];
  return { pons, ponCounts, sites: [...sites.values()], links };
}
