import { expect, test } from '@playwright/test';
import { networkFrom, searchInventory, type Inventory } from '../src/inventory';

const base = { id: 101, code: 'POP-SEM-LOCAL', name: 'POP de teste', notes: '', geometry: null };
const common = { site_id: 101, mount_id: null, slot: null, vendor: null, model: null, serial_number: null,
  template_id: null, cto_capacity: null, slot_count: null, capacity: null, geometry: null, notes: '' };
const inventory = {
  sites: [base],
  assets: [
    { ...common, id: 102, code: 'RACK-TESTE', name: 'Rack teste', kind: 'rack', capacity: 8, slot_count: 8 },
    { ...common, id: 103, code: 'FONTE-TESTE', name: 'Fonte de teste', kind: 'equipment' },
  ],
  rack_layouts: [{ rack_id: 102, start_unit: 1, descending: false }],
  rack_placements: [{ asset_id: 103, rack_id: 102, unit: 2, height: 1, face: 'front', full_depth: true }],
  cables: [], fibers: [], customers: [], services: [], ctos: [], backbone: [], ports: [], links: [],
  equipment_templates: [], cable_templates: [],
} as Inventory;

test('POP e rack pendentes não criam ponto no mapa nem busca geográfica', () => {
  expect(networkFrom(inventory).nodes).toHaveLength(0);
  expect(searchInventory(inventory)).toHaveLength(0);
  const located = { ...inventory, sites: [{ ...base, geometry: { type: 'Point' as const, coordinates: [-38, -4] as [number, number] } }] };
  expect(networkFrom(located).nodes).toHaveLength(1);
});

test('abre rack de POP sem coordenadas pelo inventário', async ({ page }, testInfo) => {
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({ status: 503, json: {} }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await panel.getByRole('combobox', { name: 'Categoria' }).selectOption('pop');
  await expect(panel.getByText('Localização pendente · não exibido no mapa')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Localizar POP-SEM-LOCAL' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Abrir POP · POP-SEM-LOCAL' }).click();
  await expect(page.getByText('Localização pendente · editar no Inventário')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Elevação do rack NetBox' })).toContainText('FONTE-TESTE');
  await page.screenshot({ path: testInfo.outputPath('pop-sem-localizacao.png') });
});
