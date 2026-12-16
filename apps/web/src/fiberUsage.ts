import type { FeatureCollection, LineString } from 'geojson';
import { validPosition } from './geography';
import type { CableRecord, Fiber, Inventory } from './inventory';

export type FiberUsageState = 'free' | 'occupied' | 'reserved' | 'maintenance' | 'unknown';
export type FiberUsageFilter = FiberUsageState | 'all';
export const fiberUsageColors: Record<FiberUsageState, string> = {
  free: '#27d3a3', occupied: '#4e9bff', reserved: '#f6c24f', maintenance: '#e56abd', unknown: '#9da7b5',
};
export const fiberUsageLabels: Record<FiberUsageState, string> = {
  free: 'Livres', occupied: 'Ocupadas', reserved: 'Reservadas', maintenance: 'Em manutenção', unknown: 'Não documentadas',
};
const emptyCounts = (): Record<FiberUsageState, number> => ({
  free: 0, occupied: 0, reserved: 0, maintenance: 0, unknown: 0,
});
export type FiberUsageRow = {
  id: number; code: string; name: string; geometry: CableRecord['geometry']; counts: Record<FiberUsageState, number>;
  registered: number; expected: number | null; missing: number | null; incomplete: boolean; state: FiberUsageState;
};

function classifyFiber(fiber: Fiber, used: Set<number>): FiberUsageState {
  if (fiber.inventory_state === 'maintenance' || fiber.status === 'maintenance') return 'maintenance';
  if (fiber.inventory_state === 'reserved' || fiber.status === 'reserved') return 'reserved';
  if (fiber.status === 'occupied' || used.has(fiber.id)) return 'occupied';
  if (fiber.inventory_state === 'free' || fiber.status === 'free') return 'free';
  return 'unknown';
}

export function fiberUsageRows(inventory: Inventory | null | undefined, allowedCableIds?: ReadonlySet<number>): FiberUsageRow[] {
  if (!inventory) return [];
  const seen = new Map<number, Map<number, Fiber | null>>();
  const invalid = new Set<number>();
  const links = new Set(inventory.links.flatMap(row => row.fiber_id == null ? [] : [row.fiber_id]));
  const templates = new Map(inventory.cable_templates.map(row => [row.id, row.strand_count]));
  for (const fiber of inventory.fibers) {
    if (allowedCableIds && !allowedCableIds.has(fiber.cable_id)) continue;
    if (!Number.isInteger(fiber.strand) || fiber.strand < 1 || fiber.strand > 144) {
      invalid.add(fiber.cable_id);
      continue;
    }
    const strands = seen.get(fiber.cable_id) ?? new Map<number, Fiber | null>();
    strands.set(fiber.strand, strands.has(fiber.strand) ? null : fiber);
    seen.set(fiber.cable_id, strands);
  }
  return inventory.cables.flatMap(cable => {
    if (allowedCableIds && !allowedCableIds.has(cable.id)) return [];
    const coords = cable.geometry?.coordinates;
    if (cable.geometry?.type !== 'LineString' || !Array.isArray(coords) || coords.length < 2 ||
        !coords.every(validPosition) || !coords.some(point => point[0] !== coords[0][0] || point[1] !== coords[0][1])) return [];
    const strands = seen.get(cable.id) ?? new Map<number, Fiber | null>();
    const count = cable.template_id == null ? undefined : templates.get(cable.template_id);
    const expected = typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= 144 ? count : null;
    const counts = emptyCounts();
    let outsideTemplate = false;
    let withinTemplate = 0;
    for (const [number, fiber] of strands) {
      if (expected != null && number > expected) outsideTemplate = true;
      else withinTemplate++;
      counts[fiber ? classifyFiber(fiber, links) : 'unknown']++;
    }
    const missing = expected == null ? null : expected - withinTemplate;
    const incomplete = expected == null || !!missing || !!counts.unknown || outsideTemplate || invalid.has(cable.id);
    const state = counts.maintenance > 0 ? 'maintenance' : counts.reserved > 0 ? 'reserved'
      : incomplete ? 'unknown' : counts.free > 0 ? 'free' : 'occupied';
    return [{
      id: cable.id, code: cable.code, name: cable.name, geometry: cable.geometry, counts,
      registered: strands.size, expected, missing, incomplete, state,
    }];
  });
}

export function matchesFiberUsage(row: FiberUsageRow, filter: FiberUsageFilter): boolean {
  return filter === 'all' || (filter === 'unknown' ? row.incomplete : row.counts[filter] > 0);
}

export function fiberUsageFeatures(rows: FiberUsageRow[], filter: FiberUsageFilter = 'all'):
  FeatureCollection<LineString, { cable_id: number; state: FiberUsageState }> {
  return { type: 'FeatureCollection', features: rows.filter(row => matchesFiberUsage(row, filter)).map(row => ({
    type: 'Feature', id: row.id, geometry: row.geometry,
    properties: { cable_id: row.id, state: filter === 'all' ? row.state : filter },
  })) };
}
