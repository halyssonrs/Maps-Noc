import { expect, test, type Page } from '@playwright/test';
import { rackInspection } from '../src/rackInspection';
import { center } from '../src/data';
import type { Asset, Inventory, Port } from '../src/inventory';

const asset = (id: number, code: string, kind: Asset['kind']): Asset => ({
  id, code, name: code, kind, site_id: 1, mount_id: null, notes: '', geometry: null, vendor: null,
  model: null, template_id: null, serial_number: null, cto_capacity: null, capacity: null, slot_count: null, slot: null,
});
const port = (id: number, asset_id: number, label: string, kind: Port['kind'] = 'optical'): Port => ({
  id, asset_id, label, kind, direction: null, notes: '', technology: 'GPON', media: 'optic',
  connector: 'LC/UPC', tx_class: null, tx_power_dbm: null, rx_power_dbm: null, min_rx_dbm: null, max_loss_db: null,
  zabbix_item_key: null, zabbix_metric_role: null, zabbix_max_age_seconds: 180, revision: 1, updated_at: null,
});
const inventory: Inventory = {
  sites: [{ id: 1, code: 'POP-LUPA', name: 'Estação fictícia', geometry: { type: 'Point', coordinates: center }, notes: '' }],
  assets: [{ ...asset(2, 'RACK-LUPA', 'rack'), slot_count: 8 }, asset(3, 'OLT-FRENTE', 'olt'), asset(4, 'SW-FRENTE', 'switch'), asset(5, 'DIO-TRÁS', 'dio'), asset(6, 'FORA-RACK', 'router')],
  ports: [
    { ...port(11, 3, 'PON 01', 'pon'), module_profile_label: 'GPON classe C+', module_form_factor: 'SFP', module_part_number: 'MÓDULO-TESTE' },
    port(12, 3, 'PON 02', 'pon'), port(13, 4, 'SFP 01'), port(14, 5, 'DIO 01'), port(15, 6, 'SFP 01'),
    { ...port(16, 5, 'Fusão interna'), editor_fiber_id: 991 },
    { ...port(17, 5, 'Frente 02'), direction: 'in' }, { ...port(18, 5, 'Traseira 02'), direction: 'out' },
  ],
  rack_layouts: [{ rack_id: 2, start_unit: 1, descending: false }],
  rack_placements: [
    { rack_id: 2, asset_id: 3, unit: 6, height: 1, face: 'front', full_depth: true },
    { rack_id: 2, asset_id: 4, unit: 4, height: 1, face: 'front', full_depth: false },
    { rack_id: 2, asset_id: 5, unit: 3, height: 1, face: 'rear', full_depth: false },
  ],
  links: [
    { id: 31, upstream_port_id: 11, downstream_port_id: 13, kind: 'patch', fiber_id: null, notes: '', cord_model_name: 'Cordão fictício LC' },
    { id: 32, upstream_port_id: 12, downstream_port_id: 14, kind: 'patch', fiber_id: null, notes: '' },
    { id: 33, upstream_port_id: 17, downstream_port_id: 18, kind: 'patch', fiber_id: null, notes: '' },
    { id: 34, upstream_port_id: 18, downstream_port_id: 15, kind: 'patch', fiber_id: null, notes: '' },
    { id: 35, upstream_port_id: 11, downstream_port_id: 17, kind: 'split', fiber_id: null, notes: '' },
  ],
  cables: [], fibers: [], customers: [], services: [], ctos: [], equipment_templates: [], cable_templates: [], backbone: [],
};

test('modelo filtra passagens internas e conhece faces das duas pontas por ID', () => {
  const view = rackInspection(inventory, inventory.rack_placements!);
  expect(view.byAsset.get(5)?.map(p => p.id)).toEqual([14, 17, 18]);
  expect(view.linksFor(11).map(row => [row.id, row.face, row.peer?.id])).toEqual([[31, 'front', 13]]);
  expect(view.linksFor(12).map(row => [row.id, row.face, row.peer?.id])).toEqual([[32, 'rear', 14]]);
  expect(view.linksFor(17)).toEqual([]);
  expect(view.linksFor(18).map(row => [row.id, row.face, row.peer?.id])).toEqual([[34, null, 15]]);
});

async function openRack(page: Page) {
  let mutations = 0;
  page.on('request', request => { if (/\/api\/v1\/inventory/.test(request.url()) && request.method() !== 'GET') mutations++; });
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/monitoring/port-states?*', route => route.fulfill({ json: { mode: null, ports: [] } }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Buscar endereço ou ativo' }).fill('pop-lupa');
  await page.getByRole('button', { name: /^POP-LUPA/ }).click();
  await page.getByRole('button', { name: 'Abrir ambiente do POP' }).click();
  const rack = page.getByRole('region', { name: 'Elevação do rack NetBox' });
  await rack.getByRole('button', { name: 'Elevação 2D' }).click();
  return { rack, writes: () => mutations };
}

test('amplia porta por teclado e destaca só cordão e módulo registrados', async ({ page }, testInfo) => {
  const { rack, writes } = await openRack(page);
  const chassis = rack.getByRole('button', { name: /OLT-FRENTE · NetBox/ });
  await chassis.focus();
  await chassis.press('Enter');
  const lens = rack.getByRole('region', { name: 'Lupa de portas de OLT-FRENTE' });
  await expect(lens).toBeFocused();
  await lens.getByRole('button', { name: 'Ampliar portas' }).click();
  await expect(lens).toHaveAttribute('data-enlarged', 'true');
  await lens.getByRole('button', { name: 'Inspecionar PON 01' }).click();
  await expect(lens.getByText('GPON classe C+ · SFP · MÓDULO-TESTE')).toBeVisible();
  await expect(lens.getByText('Cordão fictício LC · Frente')).toBeVisible();
  await expect(rack.locator('[data-cabinet-cord="31"]')).toHaveAttribute('data-active', 'true');
  await expect(rack.locator('[data-rack-device-id="4"]')).toHaveAttribute('data-rack-peer', 'true');
  await expect(rack.locator('[data-cabinet-cord="32"]')).toHaveCount(0);
  if (process.env.SOUL_RACK_LENS_SCREENSHOT) await lens.screenshot({ path: testInfo.outputPath('lupa-rack.png') });
  await lens.getByRole('button', { name: 'Fechar lupa de portas' }).click();
  await expect(chassis).toBeFocused();
  expect(writes()).toBe(0);
});

test('usa a montagem traseira documentada para inspecionar outra ponta no celular', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { rack, writes } = await openRack(page);
  await rack.getByRole('button', { name: /OLT-FRENTE · NetBox/ }).click();
  const front = rack.getByRole('region', { name: 'Lupa de portas de OLT-FRENTE' });
  await front.getByRole('button', { name: 'Inspecionar PON 02' }).click();
  await expect(front.getByText('Trajeto não desenhado nesta face.')).toBeVisible();
  await front.getByRole('button', { name: 'Ver outra ponta na traseira' }).click();
  const rear = rack.getByRole('region', { name: 'Lupa de portas de DIO-TRÁS' });
  await expect(rear.getByRole('button', { name: 'Inspecionar DIO 01' })).toHaveAttribute('aria-pressed', 'true');
  await expect(rack.getByRole('region', { name: 'Vista traseira do rack' })).toBeVisible();
  await expect(rack.locator('[data-cabinet-cord="32"]')).toHaveCount(0);
  const bounds = await rear.boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(391);
  await rear.getByRole('button', { name: 'Ver outra ponta na frente' }).click();
  await expect(front.getByRole('button', { name: 'Inspecionar PON 02' })).toHaveAttribute('aria-pressed', 'true');
  expect(writes()).toBe(0);
});
