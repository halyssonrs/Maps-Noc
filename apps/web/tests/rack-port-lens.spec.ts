import { expect, test, type Page } from '@playwright/test';
import { occupiedRackUnits, rackMounts } from '../src/rackMounts';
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

async function openRack(page: Page, fixture = inventory) {
  let mutations = 0;
  page.on('request', request => { if (/\/api\/v1\/inventory/.test(request.url()) && request.method() !== 'GET') mutations++; });
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: fixture }));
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


test('ocupação une intervalos das duas faces e ignora posições inválidas', () => {
  const rack = inventory.assets[0];
  const original = inventory.rack_placements![0];
  const rows = rackMounts(inventory, [rack]).get(rack.id)!;
  expect(occupiedRackUnits(rows, 8, 1)).toBe(3);
  expect(occupiedRackUnits([...rows,
    { ...original, unit: 6, face: 'rear' },
    { ...original, unit: 6.5, height: 1, face: 'rear' },
    { ...original, unit: 7, height: 0 },
    { ...original, unit: 9, height: 2 },
    { ...original, unit: null },
  ], 8, 1)).toBe(3.5);
});

test('vê seis racks, amplia a referência e segue um duplex até outro rack sem escrever', async ({ page }, testInfo) => {
  const racks = Array.from({ length: 5 }, (_, i) => ({
    ...asset(20 + i, ['RACK-ÓPTICO', 'RACK-B', 'RACK-C', 'RACK-D', 'RACK-VAZIO'][i], 'rack'), slot_count: 12,
  }));
  const fixture: Inventory = {
    ...inventory,
    assets: [...inventory.assets.map(a => a.id === 4 ? { ...a, vendor: 'Huawei', model: 'S6730-H24X6C' } : a),
      ...racks, asset(25, 'DIO-DUPLEX', 'dio'), { ...asset(26, 'MÓDULO-LOCAL', 'equipment'), mount_id: 21, slot: 2 }],
    ports: [...inventory.ports, port(50, 4, 'QSFP 1'), port(51, 25, 'DIO 21'), port(52, 25, 'DIO 22')],
    links: [...inventory.links, { id: 55, upstream_port_id: 50, downstream_port_id: 51, secondary_dio_port_id: 52,
      kind: 'patch', fiber_id: null, notes: '', cord_model_name: 'Cordão duplex fictício' }],
    rack_layouts: [...inventory.rack_layouts!, ...racks.map(r => ({ rack_id: r.id, start_unit: 1, descending: false }))],
    rack_placements: [...inventory.rack_placements!,
      { rack_id: 20, asset_id: 25, unit: 5, height: 1, face: 'rear', full_depth: true }],
  };
  const { rack, writes } = await openRack(page, fixture);
  const overview = page.getByRole('region', { name: 'Visão geral dos racks' });
  await expect(overview.getByRole('button')).toHaveCount(6);
  await expect(overview.getByRole('button', { name: /Abrir rack RACK-LUPA/ })).toContainText('3 / 8 U ocupadas');
  await expect(overview.getByRole('button', { name: /Abrir rack RACK-B$/ })).toContainText('1 / 12 U ocupadas');
  await expect(overview.getByRole('button', { name: /Abrir rack RACK-VAZIO/ })).toContainText('Sem equipamentos montados');
  if (process.env.SOUL_RACK_LENS_SCREENSHOT) await overview.screenshot({ path: testInfo.outputPath('racks-do-pop.png') });
  await rack.getByRole('button', { name: /SW-FRENTE · NetBox/ }).click();
  const lens = rack.getByRole('region', { name: 'Lupa de portas de SW-FRENTE' });
  await expect(lens.locator('img[data-network-panel]')).toBeVisible();
  await lens.getByRole('button', { name: 'Inspecionar QSFP 1' }).click();
  await expect(lens.getByText('TX · DIO 21')).toBeVisible();
  await expect(lens.getByText('RX · DIO 22')).toBeVisible();
  await expect(rack.locator('[data-rack-device-id="3"]')).toHaveAttribute('data-rack-muted', 'true');
  await expect(rack.locator('[data-rack-device-id="4"]')).toHaveAttribute('data-rack-muted', 'false');
  if (process.env.SOUL_RACK_LENS_SCREENSHOT) await lens.screenshot({ path: testInfo.outputPath('foco-duplex.png') });
  await lens.getByRole('button', { name: 'Abrir rack de destino · RACK-ÓPTICO' }).click();
  const dest = rack.getByRole('region', { name: 'Lupa de portas de DIO-DUPLEX' });
  await expect(dest.getByRole('button', { name: 'Inspecionar DIO 21' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dest.getByText('Vista traseira esquemática', { exact: false })).toBeVisible();
  await expect(rack.locator('[data-cabinet-duplex-rx="55"]')).toHaveCount(0);
  await expect(rack.locator('[data-rack-device-id="25"] [data-socket-focused="true"]')).toHaveCount(2);
  await dest.getByRole('button', { name: 'Abrir rack de destino · RACK-LUPA' }).click();
  await expect(lens.getByRole('button', { name: 'Inspecionar QSFP 1' })).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(overview.getByRole('button', { name: /Abrir rack RACK-VAZIO/ })).toBeVisible();
  const tile = await overview.getByRole('button', { name: /Abrir rack RACK-VAZIO/ }).boundingBox();
  expect(tile!.x + tile!.width).toBeLessThanOrEqual(391);
  await overview.getByRole('button', { name: /Abrir rack RACK-VAZIO/ }).click();
  await expect(rack.getByRole('region', { name: 'Vista frontal do rack' })).toBeVisible();
  expect(writes()).toBe(0);
});

test('prepara posições de um DIO já importado a partir do rack selecionado', async ({ page }) => {
  const base = { ...inventory, sites: [...inventory.sites], assets: [
    ...inventory.assets,
    { ...asset(21, 'SEGUNDO-RACK', 'rack'), slot_count: 10 },
    { ...asset(22, 'DIO-NOVO', 'odf'), vendor: 'Fibracem', model: 'DIO 12fo' },
    { ...asset(23, 'PAINEL-POE', 'odf'), vendor: 'JFA', model: 'Patch Panel PoE Gigabit Gerenciável 10 Portas' },
  ], rack_layouts: [...inventory.rack_layouts!, {rack_id:21,start_unit:1,descending:false}],
  rack_placements: [...inventory.rack_placements!, {rack_id:21,asset_id:22,unit:3,height:1,face:'front' as const,full_depth:false},
    {rack_id:21,asset_id:23,unit:4,height:1,face:'front' as const,full_depth:false}], ports: [...inventory.ports],
  links: [...inventory.links] };
  const rackView = await openRack(page, base);
  await page.getByLabel('Selecionar rack · 2 no POP').selectOption('21');
  await rackView.rack.getByRole('button', {name:'Cabeamento', exact:true}).click();
  const devices = rackView.rack.getByRole('list', {name:'Equipamentos na frente'});
  const dio = devices.getByRole('listitem').filter({hasText:'DIO-NOVO'});
  await expect(dio.locator('img[data-auxiliary-panel="DIO 12 FO"]')).toBeVisible();
  await expect(devices.getByRole('listitem').filter({hasText:'PAINEL-POE'})
    .getByRole('button', {name:'Abrir posições do DIO'})).toHaveCount(0);
  await dio.getByRole('button', {name:'Abrir posições do DIO'}).click();
  const panel = page.getByRole('region', {name:'Painel do DIO'});
  await expect(panel).toContainText('DIO-NOVO');
  await expect(panel.getByLabel('Capacidade física (FO)')).toHaveValue('12');
  expect(rackView.writes()).toBe(0);
  await page.route('**/api/v1/inventory/dio/22/prepare', async route => {
    expect(route.request().postDataJSON()).toEqual({capacity:12});
    base.assets[base.assets.findIndex(a=>a.id === 22)] = {...base.assets.find(a=>a.id === 22)!, capacity:12};
    for (let n=1;n<=12;n++) {
      const k = String(n).padStart(2,'0');
      base.ports.push({...port(100+n,22,`IN-${k}`), direction:'in'}, {...port(200+n,22,`OUT-${k}`), direction:'out'});
    }
    await route.fulfill({json:{positions:12}});
  });
  await panel.getByRole('button', {name:'Preparar posições frente/traseira'}).click();
  await expect(panel.getByRole('status').filter({hasText:'Posições preparadas'})).toBeVisible();
  await expect(panel.locator('.dio-position')).toHaveCount(12);
  await expect(panel.locator('.dio-position').last()).toContainText('OUT-12');
  expect(rackView.writes()).toBe(1);
});
