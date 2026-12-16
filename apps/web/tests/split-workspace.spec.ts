import { expect, test } from '@playwright/test';
import type { Asset, Inventory, Port } from '../src/inventory';
import { center } from '../src/data';
import { createNetworkIndex } from '../src/networkInspectorModel';
import { safeSplitTarget, splitGeometry, splitRackLayout, splitTargetForSelection, splitViewFor } from '../src/splitWorkspaceModel';

const pop = [-46.612, -23.55] as [number, number];
const cto = [-46.609, -23.55] as [number, number];
const asset = (id: number, code: string, kind: Asset['kind'], change: Partial<Asset> = {}): Asset => ({
  id, code, name: code, kind, site_id: 1, mount_id: null, notes: '', geometry: null, vendor: null, model: null,
  template_id: null, serial_number: null, cto_capacity: null, capacity: null, slot_count: null, slot: null,
  ...change,
});
const port = (id: number, asset_id: number, label: string, kind: Port['kind'], direction: Port['direction']): Port => ({
  id, asset_id, label, kind, direction, notes: '', technology: 'GPON', media: 'optic', connector: null,
  tx_class: null, tx_power_dbm: null, rx_power_dbm: null, min_rx_dbm: null, max_loss_db: null, zabbix_item_key: null,
  zabbix_metric_role: null, zabbix_max_age_seconds: 180, revision: 1, updated_at: null,
});
const data: Inventory = {
  sites: [{ id: 1, code: 'POP-SPLIT', name: 'POP de teste', notes: '', geometry: { type: 'Point', coordinates: pop } }],
  assets: [asset(2, 'RACK-FICTÍCIO', 'rack', { slot_count: 8 }), asset(3, 'OLT-TESTE', 'olt', { mount_id: 2, slot: 2, rack_height_u: 2 }),
    asset(4, 'CTO-SPLIT', 'cto', { geometry: { type: 'Point', coordinates: cto } }), asset(5, 'ONU-RESERVADA', 'ont', { mount_id: 2, slot: 4, geometry: { type: 'Point', coordinates: center } }),
    asset(6, 'DIO-TRASEIRO', 'dio'), asset(7, 'SW-OUTRO-POP', 'switch', { site_id: 99 })],
  rack_layouts: [{ rack_id: 2, start_unit: 1, descending: false }],
  rack_placements: [{ rack_id: 2, asset_id: 6, face: 'rear', full_depth: false, height: 1, unit: 6 },
    { rack_id: 2, asset_id: 7, face: 'front', full_depth: true, height: 1, unit: 7 }],
  ports: [port(71, 3, '1/1/1', 'pon', 'out'), port(72, 4, 'ENTRADA', 'optical', 'in'), port(73, 5, 'ENTRADA', 'optical', 'in')],
  cables: [{ id: 11, code: 'CABO-SPLIT', name: 'Cabo de teste', notes: '', pole_ids: [], template_id: null,
    reserve_m: 0, route_m: 220, origin_site_id: 1, destination_asset_id: 4, geometry: { type: 'LineString', coordinates: [pop, cto] } }],
  fibers: [{ id: 21, cable_id: 11, strand: 1 }],
  links: [{ id: 81, upstream_port_id: 71, downstream_port_id: 72, kind: 'fiber', fiber_id: 21, notes: '' }],
  customers: [{ id: 30, code: 'ASSINANTE-RESERVADO', name: 'Cliente fictício', notes: '', geometry: { type: 'Point', coordinates: center } }],
  services: [], ctos: [], equipment_templates: [], cable_templates: [], backbone: [],
};
test('painel dividido resolve somente alvos cadastrados, sem posições de assinantes', () => {
  const index = createNetworkIndex(data);
  expect(splitTargetForSelection(data, { name: 'POP-SPLIT', detail: '', kind: 'pop' })).toEqual({ kind: 'site', id: 1 });
  expect(splitTargetForSelection(data, { name: 'CABO-SPLIT', detail: '', kind: 'fiber' })).toEqual({ kind: 'cable', id: 11 });
  expect(splitTargetForSelection(data, { name: 'OLT-TESTE', detail: '', kind: 'pop', assetId: 3 })).toEqual({ kind: 'asset', id: 3 });
  expect(splitTargetForSelection(data, { name: 'ASSINANTE-RESERVADO', detail: '', kind: 'customer' })).toBeNull();
  expect(safeSplitTarget(index, { kind: 'port', id: 73 })).toBe(false);
  expect(splitGeometry(index, { kind: 'asset', id: 5 })).toBeNull();
  expect(splitGeometry(index, { kind: 'asset', id: 3 })?.label).toBe('Localizar POP vinculado');
  expect(splitViewFor(index, { kind: 'port', id: 71 })).toBe('rack');
  expect(splitViewFor(index, { kind: 'asset', id: 4 })).toBe('optical');
  expect(splitRackLayout(data, data.assets[0]).mounted.map(row => row.asset_id).sort()).toEqual([3, 6]);
  const ambiguous = { ...data, cables: [...data.cables, { ...data.cables[0], id: 12 }] };
  expect(splitTargetForSelection(ambiguous, { name: 'CABO-SPLIT', detail: '', kind: 'fiber' })).toBeNull();
});

test('tela dividida sincroniza seleção no mapa, rack e diagrama sem recriar o mapa', async ({ page }) => {
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: data }));
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({ status: 503, json: {} }));
  await page.route('**/api/v1/netbox/periodic', route => route.fulfill({ status: 404, json: {} }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(() => { (window as any).splitTestMap = (window as any).__soulMap; });
  await page.getByRole('button', { name: 'Tela dividida', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Tela dividida', exact: true });
  await expect(panel.getByText('Selecione um ponto no mapa')).toBeVisible();
  await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 16 }), pop);
  await expect.poll(() => page.evaluate(point => {
    const map = (window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(point), { layers: ['noc-pop-site'] }).some((item: any) => item.properties.name === 'POP-SPLIT');
  }, pop)).toBe(true);
  const position = await page.evaluate(point => {
    const pixel = (window as any).__soulMap.project(point);
    return { x: pixel.x, y: pixel.y };
  }, pop);
  await map.locator('canvas').click({ position });
  await expect(panel.getByRole('heading', { name: 'POP-SPLIT', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: /^RACK-FICTÍCIO/ }).click();
  await expect(panel.getByRole('region', { name: 'Prévia da elevação do rack' })).toBeVisible();
  await panel.getByRole('button', { name: 'Traseira', exact: true }).click();
  await expect(panel.getByRole('button', { name: /DIO-TRASEIRO/ })).toBeVisible();
  await expect(panel.getByText('ONU-RESERVADA')).toHaveCount(0);
  const grip = page.getByRole('separator', { name: 'Largura da tela dividida' });
  await grip.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(grip).toHaveAttribute('aria-valuenow', '36');
  const search = page.getByRole('textbox', { name: 'Buscar endereço ou ativo' });
  await search.fill('CABO-SPLIT');
  await page.getByRole('search').getByRole('button', { name: /^CABO-SPLIT/ }).click();
  await expect(panel.getByRole('region', { name: 'Prévia das fibras registradas' })).toBeVisible();
  await panel.getByRole('button', { name: /^Fibra 1$/ }).click();
  await expect(panel.getByText('Fibra 1 · Ocupada')).toBeVisible();
  await panel.getByRole('button', { name: /^CTO-SPLIT/ }).click();
  await expect(panel.getByRole('region', { name: 'Esquema técnico de conexões' })).toBeVisible();
  await expect(map).toBeVisible();
  await expect(page.getByRole('region', { name: /Ambiente do POP/ })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__soulMap === (window as any).splitTestMap)).toBe(true);
  if (process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({ path: process.env.SOUL_VISUAL_SCREENSHOTS + '/tela-dividida.png' });
  await panel.getByRole('button', { name: 'Fechar tela dividida' }).click();
  await expect(panel).toHaveCount(0);
});
