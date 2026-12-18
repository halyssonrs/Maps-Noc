import type { Asset, Inventory, RackLayout, RackPlacement } from './inventory';

export type Mounted = RackPlacement & { asset: Asset; local?: boolean };

export function rackDimensions(rack: Asset, layout?: RackLayout) {
  return { height: rack.slot_count ?? rack.capacity ?? 24, start: layout?.start_unit ?? 1, descending: layout?.descending ?? false };
}

export function rackMounts(data: Inventory, racks: Asset[]) {
  const byRack = new Map(racks.map(rack => [rack.id, [] as Mounted[]]));
  const rackAssets = new Map(racks.map(rack => [rack.id, rack]));
  const assets = new Map(data.assets.map(asset => [asset.id, asset]));
  const imported = new Set<string>();
  for (const p of data.rack_placements ?? []) {
    const rack = rackAssets.get(p.rack_id), asset = assets.get(p.asset_id);
    if (!rack || !asset || asset.site_id !== rack.site_id) continue;
    byRack.get(rack.id)!.push({ ...p, asset });
    imported.add(rack.id + ':' + asset.id);
  }
  for (const asset of data.assets) {
    const rack = asset.mount_id == null ? undefined : rackAssets.get(asset.mount_id);
    if (!rack || asset.site_id !== rack.site_id || asset.slot == null || imported.has(rack.id + ':' + asset.id)) continue;
    byRack.get(rack.id)!.push({ asset, asset_id: asset.id, rack_id: rack.id, unit: asset.slot,
      height: asset.rack_height_u ?? 1, face: 'front', full_depth: true, local: true });
  }
  return byRack;
}

export function inRack(p: RackPlacement, height: number, start: number): p is RackPlacement & { unit: number } {
  return p.unit !== null && Number.isFinite(p.unit) && Number.isFinite(p.height)
    && p.height > 0 && p.unit >= start && p.unit + p.height <= start + height;
}

export function occupiedRackUnits(rows: RackPlacement[], height: number, start: number) {
  let occupied = 0, end = start;
  const intervals = rows.filter(p => inRack(p, height, start)).map(p => [p.unit!, p.unit! + p.height]);
  for (const [first, last] of intervals.sort((a, b) => a[0] - b[0])) {
    occupied += Math.max(0, last - Math.max(first, end));
    end = Math.max(end, last);
  }
  return occupied;
}
