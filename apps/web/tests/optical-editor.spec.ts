import { expect, test } from '@playwright/test';
import { cableFiberLayout, fiberStatus } from '../src/cableLayout';
import type { Inventory, InventoryLink } from '../src/inventory';

test('seleciona fibras, termina o cabo e registra uma fusão entre padrões diferentes', async ({ page }) => {
  const location = { notes: '', geometry: { type: 'Point' as const, coordinates: [-46.6, -23.55] as [number, number] } };
  const asset = { ...location, site_id: null, mount_id: null, vendor: null, model: null, template_id: null, serial_number: null, cto_capacity: null, capacity: null, slot_count: null, slot: null };
  const optical = { technology: 'unknown', media: 'fiber', connector: null, tx_class: null, tx_power_dbm: null,
    rx_power_dbm: null, min_rx_dbm: null, max_loss_db: null, zabbix_item_key: null, zabbix_metric_role: null,
    zabbix_max_age_seconds: 300, revision: 1, updated_at: null };
  const data: Inventory = {
    sites: [], customers: [], services: [], ctos: [], backbone: [], equipment_templates: [],
    assets: [{ ...asset, id: 1, code: 'OLT-TESTE', name: 'OLT fictícia', kind: 'olt' }, { ...asset, id: 2, code: 'CTO-TESTE', name: 'CTO fictícia', kind: 'cto' },
      { ...asset, id: 3, code: 'ONU-TESTE', name: 'ONU fictícia', kind: 'ont' }],
    ports: [{ ...optical, id: 11, asset_id: 1, label: 'PON 1', kind: 'pon', direction: 'out', notes: '' }, { ...optical, id: 22, asset_id: 2, label: 'Entrada 1', kind: 'optical', direction: 'in', notes: '' }, { ...optical, id: 23, asset_id: 2, label: 'Entrada 2', kind: 'optical', direction: 'in', notes: '' }, { ...optical, id: 12, asset_id: 1, label: 'PON 2', kind: 'pon', direction: 'out', notes: '' }],
    cables: [{ id: 1, code: 'CABO-TESTE', name: 'Cabo fictício', notes: '', geometry: { type: 'LineString', coordinates: [[-46.6, -23.55], [-46.61, -23.56]] }, pole_ids: [], template_id: 1, reserve_m: 0, route_m: 100 }],
    cable_templates: [{ id: 1, name: 'Modelo', construction: 'asu', vendor: null, model: null, strand_count: 2, fibers_per_tube: 2, color_standard: 'abnt' }],
    fibers: [{ id: 101, cable_id: 1, strand: 1 }, { id: 102, cable_id: 1, strand: 2 }],
    links: [{ id: 1, upstream_port_id: 12, downstream_port_id: 23, kind: 'fiber', fiber_id: 101, notes: '' }],
  };
  data.ports.push({ ...optical, id: 24, asset_id: 2, label: 'Saída 1', kind: 'optical', direction: 'out', notes: '' },
    { ...optical, id: 31, asset_id: 3, label: 'GPON', kind: 'optical', direction: 'in', notes: '' });
  data.cables.push({ ...data.cables[0], id: 2, code: 'DROP-TESTE', template_id: 2 });
  data.cable_templates.push({ ...data.cable_templates[0], id: 2, name: 'Drop fictício', construction: 'drop', strand_count: 1, fibers_per_tube: 1, color_standard: 'tia598' });
  data.fibers.push({ id: 201, cable_id: 2, strand: 1 });
  data.links.push({ id: 3, upstream_port_id: 24, downstream_port_id: 31, kind: 'fiber', fiber_id: 201, notes: '' });
  let created: Omit<InventoryLink, 'id'> | undefined;
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: data }));
  await page.route('**/api/v1/inventory/links', async route => {
    created = route.request().postDataJSON();
    data.links.push({ id: 2, ...created! });
    await route.fulfill({ status: 201, json: data.links.at(-1) });
  });
  let fused: unknown;
  await page.route('**/api/v1/inventory/fiber-splices', async route => {
    fused = route.request().postDataJSON();
    data.links.push({ id: 4, upstream_port_id: 22, downstream_port_id: 24, kind: 'patch', fiber_id: null, notes: '', splice_in_edge_id: 2, splice_out_edge_id: 3 });
    await route.fulfill({ status: 201, json: { id: 4 } });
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
  await expect(page.getByRole('button', { name: /Fibra 1 .*Ocupada/ })).toBeDisabled();
  await page.getByRole('button', { name: /Fibra 2 .*Livre/ }).click();
  await page.getByRole('group', { name: 'Destino', exact: true }).getByLabel('Equipamento').selectOption('2');
  await page.getByRole('button', { name: 'Entrada 1', exact: true }).click();
  await expect(page.getByLabel('Prévia da conexão')).toContainText('CABO-TESTE · Fibra 2');
  await expect(save).toBeEnabled();
  await save.click();
  await expect.poll(() => created).toEqual({ kind: 'fiber', upstream_port_id: 11, downstream_port_id: 22, fiber_id: 102, notes: '' });
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: 'Usar formulário clássico' }).click();
  await expect(page.getByLabel('Porta a montante')).toBeVisible();
  await page.getByText('Fundir fibras de dois cabos', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Equipamento da fusão' }).selectOption('2');
  const incoming = page.getByRole('combobox', { name: /^Fibra de entrada/ });
  const outgoing = page.getByRole('combobox', { name: /^Fibra de saída/ });
  await incoming.selectOption('102');
  await expect(incoming.locator('option:checked')).toContainText('tubo 1/2 · Brasileiro');
  await outgoing.selectOption('201');
  await expect(outgoing.locator('option:checked')).toContainText('tubo 1/1 · TIA-598');
  await page.getByRole('button', { name: 'Registrar fusão' }).click();
  await expect.poll(() => fused).toEqual({ upstream_fiber_id: 102, downstream_fiber_id: 201, notes: '' });
  await expect(page.getByText('Fusão de fibras', { exact: true })).toBeVisible();
});

test('gera a identificação de 144 fibras e preserva marcações do fabricante', () => {
  const model: Inventory['cable_templates'][number] = { id: 1, name: 'Simulado', construction: 'asu', vendor: null, model: null,
    strand_count: 144, fibers_per_tube: 12, color_standard: 'abnt' };
  const fibers = Array.from({ length: 144 }, (_, index) => ({ id: index + 1, cable_id: 1, strand: index + 1 }));
  const brazil = cableFiberLayout(undefined, model, fibers);
  const tia = cableFiberLayout(undefined, { ...model, color_standard: 'tia598' }, fibers);
  expect(brazil.size).toBe(12);
  expect(brazil.get(12)?.fibers.at(-1)).toMatchObject({ strand: 144, tube: 12, position: 12 });
  expect(brazil.get(1)?.fibers[0].color).not.toBe(tia.get(1)?.fibers[0].color);
  const custom = cableFiberLayout(undefined, { ...model, color_standard: 'custom', fibers_per_tube: 13,
    fiber_colors: ['#112233'], fiber_marks: ['2 anéis'], tube_colors: ['#445566'], tube_marks: ['#000000'] }, fibers);
  expect(custom.get(12)?.fibers).toHaveLength(1);
  expect(custom.get(1)?.mark).toMatchObject({ color: '#445566', tracer: '#000000' });
  expect(custom.get(12)?.mark.tracer).toBeUndefined();
  expect(custom.get(1)?.fibers[1].mark).toBeUndefined();
  expect(custom.get(12)?.fibers[0]).toMatchObject({ color: '#112233', mark: '2 anéis', strand: 144 });
  expect(fiberStatus({ ...fibers[0], status: 'maintenance' }, new Set([1]))).toBe('maintenance');
});
