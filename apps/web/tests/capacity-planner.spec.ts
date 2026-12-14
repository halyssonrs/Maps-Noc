import { expect, test } from '@playwright/test';
import { indexCapacity } from '../src/capacityPlanning';
import type { Asset, Inventory, InventoryLink, Port } from '../src/inventory';

const location = (id: number, code: string) => ({
  id, code, name: code, notes: '', geometry: { type: 'Point' as const, coordinates: [-38.6, -3.7] as [number, number] },
});
const asset = (id: number, code: string, kind: Asset['kind'], site_id: number, mount_id: number | null = null): Asset => ({
  ...location(id, code), kind, site_id, mount_id, vendor: null, model: null, template_id: null,
  serial_number: null, cto_capacity: kind === 'cto' ? 3 : null, capacity: null, slot_count: null, slot: null,
});
const port = (id: number, asset_id: number, label: string, kind: Port['kind'], direction: Port['direction']): Port => ({
  id, asset_id, label, kind, direction, notes: '', technology: 'gpon', media: 'singlemode',
  connector: null, tx_class: null, tx_power_dbm: null, rx_power_dbm: null, min_rx_dbm: null, max_loss_db: null,
  zabbix_item_key: null, zabbix_metric_role: null, zabbix_max_age_seconds: 300, revision: 1, updated_at: null,
});
const edge = (id: number, u: number, d: number, kind: InventoryLink['kind'], fiber_id: number | null = null): InventoryLink => ({
  id, kind, upstream_port_id: u, downstream_port_id: d, fiber_id, notes: '',
});
const line = { type: 'LineString' as const, coordinates: [[-38.6, -3.7], [-38.601, -3.7]] as [number, number][] };

export function inventoryFixture(): Inventory {
  return {
    sites: [location(1, 'POP-TESTE'), location(2, 'POP-DISTANTE')],
    assets: [
      asset(1, 'OLT-TESTE', 'olt', 1), asset(2, 'CTO-TESTE', 'cto', 1), asset(3, 'SPL-TESTE', 'splitter', 1, 2),
      asset(4, 'ONT-TESTE', 'ont', 1, 2), asset(5, 'OLT-DISTANTE', 'olt', 2),
      asset(6, 'DIO-TESTE', 'dio', 1), asset(7, 'CTO-DISTANTE', 'cto', 2),
    ],
    ports: [port(1, 1, '0/1/0', 'pon', 'out'), port(2, 1, '0/1/1', 'pon', 'out'),
      port(3, 3, 'IN', 'optical', 'in'), port(4, 3, 'OUT-1', 'optical', 'out'), port(5, 3, 'OUT-2', 'optical', 'out'),
      port(6, 3, 'OUT-3', 'optical', 'out'), port(7, 4, 'PON', 'optical', 'in'),
      port(8, 6, 'IN-01', 'optical', 'in'), port(9, 6, 'OUT-01', 'optical', 'out')],
    cables: [{ ...location(3, 'CAB-TESTE'), geometry: line, pole_ids: [], template_id: null, route_m: 100,
      reserve_m: 20, origin_asset_id: 1, destination_asset_id: 2 }],
    fibers: [{ id: 1, cable_id: 3, strand: 1, status: 'occupied', inventory_state: 'free' },
      { id: 2, cable_id: 3, strand: 2, status: 'free', inventory_state: 'free' },
      { id: 3, cable_id: 3, strand: 3, status: 'occupied', inventory_state: 'reserved' },
      { id: 4, cable_id: 3, strand: 4, status: 'maintenance', inventory_state: 'maintenance' },
      { id: 5, cable_id: 3, strand: 5 }],
    links: [edge(1, 1, 3, 'fiber', 1), edge(2, 3, 4, 'split'), edge(3, 3, 5, 'split'),
      edge(4, 3, 6, 'split'), edge(5, 4, 7, 'patch'), edge(6, 8, 9, 'patch')],
    ctos: [{ id: 2, capacity: 3, occupied: 0, registered: 0, available: 3 }],
    customers: [location(1, 'CLIENTE-FICTICIO')],
    services: [{ id: 1, code: 'SVC-TESTE', customer_id: 1, ont_port_id: 7, active: true },
      { id: 2, code: 'SVC-DUPLICADO', customer_id: 1, ont_port_id: 7, active: true }],
    backbone: [{ id: 1, code: 'BACKBONE-TESTE', geometry: line, capacity_bps: 1_000_000_000 }],
    equipment_templates: [], cable_templates: [],
  };
}

test('computes unique subscribers and allocated, reserved, maintenance and unknown fiber use separately', () => {
  const data = inventoryFixture();
  const report = indexCapacity(data);
  expect(report.activeClientsByPon.get(1)?.size).toBe(1);
  expect(report.cablesByPon.get(1)?.has(3)).toBe(true);
  expect(data.fibers.map(report.fiberUse)).toEqual(['occupied', 'free', 'reserved', 'maintenance', 'unknown']);
  expect(report.isUnlinkedPort(data.ports[7])).toBe(true); // DIO internal pairing only.
  expect(report.isUnlinkedPort(data.ports[0])).toBe(false);
  expect(indexCapacity({ ...data, backbone_ports: [{ id: data.ports[7].id }] }).isUnlinkedPort(data.ports[7])).toBe(false);
  const cto = report.ctoInventory(data.assets[1], 1);
  expect(cto.usable.map(p => p.label)).toEqual(['OUT-2', 'OUT-3']);
  expect(cto.slots).toBe(2);
  expect(report.ctoInventory(data.assets[1], 2).slots).toBeNull();
});

test('does not infer possible additions on competing paths or unserviceable fiber', () => {
  const data = inventoryFixture();
  data.links.push(edge(7, 2, 3, 'patch'));
  expect(indexCapacity(data).ctoInventory(data.assets[1], 1).slots).toBeNull();
  data.links.pop();
  data.fibers[0].inventory_state = 'maintenance';
  expect(indexCapacity(data).ctoInventory(data.assets[1], 1).slots).toBeNull();
  expect(indexCapacity(data).activeClientsByPon.get(1)).toBeUndefined();
});

test('shows cadastral limits and scenario only, without any inventory write', async ({ page }) => {
  const methods: string[] = [];
  await page.route('**/api/v1/inventory', async route => {
    methods.push(route.request().method());
    await route.fulfill({ json: inventoryFixture() });
  });
  await page.route('**/api/v1/inventory/**', async route => {
    methods.push(route.request().method());
    await route.abort();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Engenharia', exact: true }).click();
  await page.getByRole('button', { name: 'Planejamento de ampliação', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Planejamento de ampliação' });
  await panel.getByRole('combobox', { name: 'POP', exact: true }).selectOption('1');
  expect(await panel.getByRole('combobox', { name: 'OLT', exact: true }).locator('option').allTextContents()).not.toContain('OLT-DISTANTE');
  await panel.getByRole('combobox', { name: 'OLT', exact: true }).selectOption('1');
  await expect(panel.getByText('OLT-TESTE · 1 PON(s) sem ligação cadastrada')).toBeVisible();
  await panel.getByLabel('Porta PON').selectOption('1');
  await panel.getByLabel('CTO de destino').selectOption('2');
  await panel.getByLabel('Cabo para inspecionar').selectOption('3');
  await expect(panel.getByText('CAB-TESTE · 1 fibra(s) livres no cadastro')).toBeVisible();
  await expect(panel.getByText('1 ocupadas · 1 reservadas · 1 em manutenção · 1 sem estado')).toBeVisible();
  await panel.getByLabel('Backbone para comparar').selectOption('1');
  await panel.getByLabel('Novos clientes projetados').fill('4');
  await panel.getByLabel('Limite de clientes da PON informado (opcional)').fill('4');
  await panel.getByLabel('Tráfego de referência no backbone (Mbps)').fill('900');
  await panel.getByLabel('Acréscimo simultâneo por novo cliente (Mbps)').fill('30');
  await panel.getByLabel('Fibras a usar no cenário (opcional)').fill('1');
  await expect(panel.getByText(/1 cliente\(s\) distintos.*5 após a ampliação/)).toBeVisible();
  await expect(panel.getByText('Faltam 2 saídas documentadas na CTO.')).toBeVisible();
  await expect(panel.getByText('O total projetado ultrapassa o limite informado para esta PON.')).toBeVisible();
  await expect(panel.getByText(/102% de utilização simulada/)).toBeVisible();
  await expect(panel.getByText(/Nenhuma foi reservada/)).toBeVisible();
  await panel.getByLabel('Novos clientes projetados').fill('2');
  await expect(panel.getByText(/O cenário cabe nas saídas cadastradas/)).toBeVisible();
  expect(methods).toContain('GET');
  expect(methods.every(m => m === 'GET')).toBe(true);
});
