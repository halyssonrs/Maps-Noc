import { expect, test } from '@playwright/test';
import type { Inventory, InventoryLink } from '../src/inventory';

test('seleciona portas e fibras disponíveis e grava a ligação pela API', async ({ page }) => {
  const location = { notes: '', geometry: { type: 'Point' as const, coordinates: [-46.6, -23.55] as [number, number] } };
  const asset = { ...location, site_id: null, mount_id: null, vendor: null, model: null, template_id: null, serial_number: null, cto_capacity: null, capacity: null, slot_count: null, slot: null };
  const optical = { technology: 'unknown', media: 'fiber', connector: null, tx_class: null, tx_power_dbm: null,
    rx_power_dbm: null, min_rx_dbm: null, max_loss_db: null, zabbix_item_key: null, zabbix_metric_role: null,
    zabbix_max_age_seconds: 300, revision: 1, updated_at: null };
  const data: Inventory = {
    sites: [], customers: [], services: [], ctos: [], backbone: [], equipment_templates: [],
    assets: [{ ...asset, id: 1, code: 'OLT-TESTE', name: 'OLT fictícia', kind: 'olt' }, { ...asset, id: 2, code: 'CTO-TESTE', name: 'CTO fictícia', kind: 'cto' }],
    ports: [{ ...optical, id: 11, asset_id: 1, label: 'PON 1', kind: 'pon', direction: 'out', notes: '' }, { ...optical, id: 22, asset_id: 2, label: 'Entrada 1', kind: 'optical', direction: 'in', notes: '' }, { ...optical, id: 23, asset_id: 2, label: 'Entrada 2', kind: 'optical', direction: 'in', notes: '' }, { ...optical, id: 12, asset_id: 1, label: 'PON 2', kind: 'pon', direction: 'out', notes: '' }],
    cables: [{ id: 1, code: 'CABO-TESTE', name: 'Cabo fictício', notes: '', geometry: { type: 'LineString', coordinates: [[-46.6, -23.55], [-46.61, -23.56]] }, pole_ids: [], template_id: 1, reserve_m: 0, route_m: 100 }],
    cable_templates: [{ id: 1, name: 'Modelo', construction: 'asu', vendor: null, model: null, strand_count: 2, fibers_per_tube: 2 }],
    fibers: [{ id: 101, cable_id: 1, strand: 1 }, { id: 102, cable_id: 1, strand: 2 }],
    links: [{ id: 1, upstream_port_id: 12, downstream_port_id: 23, kind: 'fiber', fiber_id: 101, notes: '' }],
  };
  let created: Omit<InventoryLink, 'id'> | undefined;
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: data }));
  await page.route('**/api/v1/inventory/links', async route => {
    created = route.request().postDataJSON();
    data.links.push({ id: 2, ...created! });
    await route.fulfill({ status: 201, json: data.links.at(-1) });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  await page.getByRole('button', { name: 'Conexões', exact: true }).click();
  const save = page.getByRole('button', { name: 'Cadastrar ligação' });
  await expect(save).toBeDisabled();
  await page.getByRole('group', { name: 'Origem', exact: true }).getByLabel('Equipamento').selectOption('1');
  await page.getByRole('button', { name: 'PON 1', exact: true }).click();
  await expect(page.getByRole('button', { name: 'PON 2', exact: true })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Cabo', exact: true }).selectOption('1');
  await expect(page.getByRole('button', { name: 'Fibra 1 Em uso' })).toBeDisabled();
  await page.getByRole('button', { name: 'Fibra 2 Livre' }).click();
  await page.getByRole('group', { name: 'Destino', exact: true }).getByLabel('Equipamento').selectOption('2');
  await page.getByRole('button', { name: 'Entrada 1', exact: true }).click();
  await expect(page.getByLabel('Prévia da conexão')).toContainText('CABO-TESTE · Fibra 2');
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(() => created).toEqual({ kind: 'fiber', upstream_port_id: 11, downstream_port_id: 22, fiber_id: 102, notes: '' });
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: 'Usar formulário clássico' }).click();
  await expect(page.getByLabel('Porta a montante')).toBeVisible();
});
