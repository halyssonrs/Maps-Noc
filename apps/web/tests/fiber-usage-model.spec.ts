import { expect, test } from '@playwright/test';
import { fiberUsageFeatures, fiberUsageRows } from '../src/fiberUsage';
import type { Inventory } from '../src/inventory';

const cable = (id: number, template_id: number | null = 1) => ({
  id, code: 'SINTÉTICO-' + id, name: 'Cabo de teste',
  template_id, geometry: { type: 'LineString' as const, coordinates: [[-46, -23], [-45.99, -23]] },
});
function fixture() {
  return {
    cables: [cable(1), cable(2), cable(3, null), cable(4), cable(5), cable(6)],
    cable_templates: [{ id: 1, strand_count: 4 }],
    fibers: [
      { id: 11, cable_id: 1, strand: 1, inventory_state: 'free' },
      { id: 12, cable_id: 1, strand: 2, inventory_state: 'free' },
      { id: 13, cable_id: 1, strand: 3, inventory_state: 'reserved' },
      { id: 14, cable_id: 1, strand: 4, inventory_state: 'maintenance' },
      { id: 21, cable_id: 2, strand: 1, status: 'occupied' },
      { id: 22, cable_id: 2, strand: 3 },
      { id: 31, cable_id: 3, strand: 1, status: 'free' },
      ...[1, 2, 3, 4].map(strand => ({ id: 40 + strand, cable_id: 4, strand, status: 'occupied' })),
      ...[1, 2, 3, 4].map(strand => ({ id: 50 + strand, cable_id: 5, strand, inventory_state: 'free' })),
      { id: 61, cable_id: 6, strand: 1, status: 'free' },
      { id: 62, cable_id: 6, strand: 1, status: 'free' },
    ],
    links: [{ fiber_id: 12 }, { fiber_id: 14 }],
  } as unknown as Inventory;
}

test('classifica apenas estados documentados e não considera ligação ou lacuna como livre', () => {
  const rows = fiberUsageRows(fixture());
  expect(rows[0]).toMatchObject({ state: 'maintenance', missing: 0, incomplete: false,
    counts: { free: 1, occupied: 1, reserved: 1, maintenance: 1, unknown: 0 } });
  expect(rows[1]).toMatchObject({ state: 'unknown', missing: 2, incomplete: true,
    counts: { free: 0, occupied: 1, unknown: 1 } });
  expect(rows[2]).toMatchObject({ state: 'unknown', missing: null, incomplete: true, counts: { free: 1 } });
  expect(rows[3]).toMatchObject({ state: 'occupied', counts: { occupied: 4 } });
  expect(rows[4]).toMatchObject({ state: 'free', counts: { free: 4 } });
  expect(rows[5]).toMatchObject({ state: 'unknown', registered: 1, counts: { free: 0, unknown: 1 } });
});

test('filtra estados em cabos mistos e mantém apenas geometrias válidas do recorte', () => {
  const inv = fixture();
  inv.cables[4].geometry.coordinates[0][0] = 190;
  const rows = fiberUsageRows(inv, new Set([1, 3, 5]));
  expect(fiberUsageFeatures(rows).features.map(f => [f.id, f.properties.state])).toEqual([[1, 'maintenance'], [3, 'unknown']]);
  expect(fiberUsageFeatures(rows, 'free').features.map(f => [f.id, f.properties.state])).toEqual([[1, 'free'], [3, 'free']]);
  expect(fiberUsageFeatures(rows, 'reserved').features.map(f => f.id)).toEqual([1]);
  expect(fiberUsageFeatures(rows, 'unknown').features.map(f => f.id)).toEqual([3]);
});
