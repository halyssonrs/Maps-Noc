import type { FeatureCollection } from 'geojson';
import type { Inventory, Asset, RackPlacement } from './inventory';
import { validPosition } from './geography';
import type { Selection } from './MapCanvas';
import { createNetworkIndex, type NetworkTarget } from './networkInspectorModel';

export type SplitView = 'rack' | 'topology' | 'optical';
type NetworkIndex = ReturnType<typeof createNetworkIndex>;

/** Map callbacks have IDs for assets and codes for POPs/cables. Refuse
 * double matches and never turn a subscriber marker into a split target. */
export function splitTargetForSelection(data: Inventory | null, selection: Selection | null): NetworkTarget | null {
  if (!data || !selection?.kind || selection.kind === 'customer' || selection.kind === 'ont') return null;
  const unique = (rows: { id: number; code: string }[], kind: NetworkTarget['kind']) => {
    const matches = rows.filter(row => row.code === selection.name);
    return matches.length === 1 ? { kind, id: matches[0].id } : null;
  };
  if (selection.kind === 'fiber') return unique(data.cables, 'cable');
  if (selection.assetId != null) {
    const row = data.assets.find(asset => asset.id === selection.assetId);
    // NetBox/OLT may have the broader POP map symbol, but the recorded ID wins.
    return row && row.kind !== 'ont' && row.code === selection.name ? { kind: 'asset', id: row.id } : null;
  }
  if (selection.kind === 'pop') return unique(data.sites, 'site');
  return unique(data.assets.filter(asset => asset.kind === selection.kind && asset.kind !== 'ont'), 'asset');
}

export function splitAsset(index: NetworkIndex, target: NetworkTarget | null): Asset | undefined {
  if (!target) return;
  if (target.kind === 'asset') return index.assets.get(target.id);
  const port = target.kind === 'port' ? index.ports.get(target.id) : undefined;
  return port ? index.assets.get(port.asset_id) : undefined;
}

export function safeSplitTarget(index: NetworkIndex, target: NetworkTarget): boolean {
  return Boolean(index.item(target)) && splitAsset(index, target)?.kind !== 'ont';
}

export function splitViewFor(index: NetworkIndex, target: NetworkTarget | null): SplitView {
  const asset = splitAsset(index, target);
  if (target?.kind === 'cable' || asset?.kind === 'cto' || asset?.kind === 'splice') return 'optical';
  if (asset?.kind === 'rack' || (asset && index.assetRack(asset.id))) return 'rack';
  return 'topology';
}

/** No proximity, inferred path, or customer coordinates. A rack/device
 * without a marker can locate its registered POP, explicitly as a POP. */
export function splitGeometry(index: NetworkIndex, target: NetworkTarget): { data: FeatureCollection; label: string } | null {
  if (!safeSplitTarget(index, target)) return null;
  const active = index.item(target);
  if (!active) return null;
  const location = (geometry: FeatureCollection['features'][number]['geometry'], label: string): { data: FeatureCollection; label: string } =>
    ({ data: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry, properties: {} }] }, label });
  if ('geometry' in active && active.geometry?.type === 'LineString' &&
      active.geometry.coordinates.length >= 2 && active.geometry.coordinates.every(validPosition)) {
    return location(active.geometry, 'Localizar cabo no mapa');
  }
  const asset = splitAsset(index, target);
  const point = 'point' in active ? active.point : asset?.geometry?.coordinates;
  if (validPosition(point) && (point[0] !== 0 || point[1] !== 0)) {
    return location({ type: 'Point', coordinates: point }, target.kind === 'port' ? 'Localizar equipamento no mapa' : 'Localizar no mapa');
  }
  const pop = asset?.site_id == null ? undefined : index.sites.get(asset.site_id);
  const popPoint = pop?.geometry?.coordinates;
  return pop && validPosition(popPoint) && (popPoint[0] !== 0 || popPoint[1] !== 0)
    ? location({ type: 'Point', coordinates: popPoint }, 'Localizar POP vinculado') : null;
}

export function splitRackLayout(data: Inventory, rack: Asset) {
  const assets = new Map(data.assets.map(asset => [asset.id, asset]));
  const layout = data.rack_layouts?.find(row => row.rack_id === rack.id);
  const imported = (data.rack_placements ?? []).filter(row => row.rack_id === rack.id);
  const importedIds = new Set(imported.map(row => row.asset_id));
  const rows: (RackPlacement & { asset: Asset; local?: boolean })[] = imported.flatMap(row => {
    const asset = assets.get(row.asset_id);
    return asset && asset.id !== rack.id && asset.site_id === rack.site_id && asset.kind !== 'ont' ? [{ ...row, asset }] : [];
  });
  for (const asset of data.assets) {
    if (asset.mount_id !== rack.id || asset.id === rack.id || asset.site_id !== rack.site_id ||
        asset.kind === 'ont' || importedIds.has(asset.id)) continue;
    rows.push({ asset, asset_id: asset.id, rack_id: rack.id, unit: asset.slot, height: asset.rack_height_u ?? 1,
      face: 'front', full_depth: true, local: true });
  }
  const height = rack.slot_count ?? rack.capacity;
  const start = layout?.start_unit ?? 1;
  const descending = layout?.descending ?? false;
  const units = Number.isInteger(height) && height! > 0 && height! <= 120 && Number.isFinite(start)
    ? Array.from({ length: height! }, (_, i) => start + (descending ? i : height! - 1 - i)) : [];
  const mounted = rows.filter(row => units.length > 0 && row.unit != null && Number.isFinite(row.unit) && row.unit >= start &&
      Number.isFinite(row.height) && row.height > 0 && row.unit + row.height <= start + units.length);
  const mountedIds = new Set(mounted.map(row => row.asset_id));
  return { units, start, descending, mounted, unplaced: rows.filter(row => !mountedIds.has(row.asset_id)) };
}
