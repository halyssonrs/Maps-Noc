import { expect, test, type Page } from '@playwright/test';
import { center } from '../src/data';
import type { Asset, Inventory, Port } from '../src/inventory';

const asset = (id: number, code: string, kind: Asset['kind'], mount_id: number | null = null): Asset => ({
  id, code, name: code, kind, site_id: 1, mount_id, notes: '', geometry: null,
  vendor: null, model: null, template_id: null, serial_number: null, cto_capacity: null,
  capacity: null, slot_count: null, slot: null,
});
const port = (id: number, asset_id: number, label: string, kind: Port['kind']): Port => ({
  id, asset_id, label, kind, direction: null, notes: '', technology: 'GPON', media: 'optic',
  connector: null, tx_class: null, tx_power_dbm: null, rx_power_dbm: null, min_rx_dbm: null, max_loss_db: null,
  zabbix_item_key: null, zabbix_metric_role: null, zabbix_max_age_seconds: 180, revision: 1, updated_at: null,
});
const inventory: Inventory = {
  sites: [{ id: 1, code: 'POP-TESTE', name: 'Estação fictícia', geometry: { type: 'Point', coordinates: center }, notes: '' }],
  assets: [asset(2, 'RACK-A', 'rack'), asset(3, 'OLT-INTERNA', 'olt', 2),
    { ...asset(4, 'CTO-TESTE', 'cto'), geometry: { type: 'Point', coordinates: [-46.616, -23.554] } },
    asset(5, 'SW-NÃO-VINCULADO', 'switch')],
  ports: [port(11, 3, '0/1/8', 'pon'), port(12, 4, 'ENTRADA', 'optical'), port(13, 5, 'ETH-1', 'ethernet')],
  cables: [{ id: 21, code: 'CABO-TESTE', name: 'Tronco fictício', notes: '',
    geometry: { type: 'LineString', coordinates: [center, [-46.616, -23.554]] },
    reserve_m: 0, route_m: 100, pole_ids: [], template_id: null, destination_asset_id: 4 }],
  fibers: [{ id: 31, cable_id: 21, strand: 1 }],
  links: [{ id: 41, upstream_port_id: 11, downstream_port_id: 12, fiber_id: 31, kind: 'fiber', notes: '' }],
  customers: [{ id: 51, code: 'CLIENTE-RESERVADO', name: 'Cliente fictício', geometry: { type: 'Point', coordinates: center }, notes: '' }],
  services: [], ctos: [], equipment_templates: [], cable_templates: [], backbone: [],
};

async function mock(page: Page) {
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false');
}
const inspector = (page: Page) => page.getByRole('region', { name: 'Detalhes do elemento' });
async function search(page: Page, query: string, result: RegExp) {
  await page.getByRole('textbox', { name: 'Buscar endereço ou ativo' }).fill(query);
  await page.getByRole('button', { name: result }).click();
}
async function snapshotCamera(page: Page) {
  return page.evaluate(() => {
    const map = (window as any).__soulMap;
    return { zoom: map.getZoom(), center: map.getCenter().toArray() };
  });
}
test('do POP ao rack, PON e CTO: navega só por vínculos reais sem mover a câmera', async ({ page }) => {
  await mock(page);
  const camera = await snapshotCamera(page);
  await search(page, 'pop-teste', /^POP-TESTE/);
  const details = inspector(page);
  await expect(details.getByRole('heading', { name: 'POP-TESTE', exact: true })).toBeVisible();
  await details.getByRole('region', { name: 'Racks', exact: true }).getByRole('button', { name: /^RACK-A/ }).click();
  await details.getByRole('button', { name: /^OLT-INTERNA/ }).click();
  await expect(details.getByRole('button', { name: /SW-NÃO-VINCULADO/ })).toHaveCount(0);
  await details.getByRole('button', { name: /^0\/1\/8/ }).click();
  await expect(details.getByRole('navigation', { name: 'Local no inventário' })).toContainText('POP-TESTERACK-AOLT-INTERNA');
  await details.getByRole('region', { name: 'Cabos vinculados' }).getByRole('button', { name: /^CABO-TESTE/ }).click();
  await details.getByRole('region', { name: 'Extremidade Z' }).getByRole('button', { name: /^CTO-TESTE/ }).click();
  await expect(details.getByRole('heading', { name: 'CTO-TESTE', exact: true })).toBeVisible();
  await details.getByRole('button', { name: 'Voltar na navegação' }).click();
  await expect(details.getByRole('heading', { name: 'CABO-TESTE', exact: true })).toBeVisible();
  await details.getByRole('button', { name: 'Avançar na navegação' }).click();
  await expect(details.getByRole('heading', { name: 'CTO-TESTE', exact: true })).toBeVisible();
  expect(await snapshotCamera(page)).toEqual(camera);
});

test('busca porta sem coordenadas, redimensiona pelo teclado e não indexa dados de cliente', async ({ page }) => {
  await mock(page);
  const query = page.getByRole('textbox', { name: 'Buscar endereço ou ativo' });
  await query.fill('CLIENTE-RESERVADO');
  await expect(page.getByText('Nenhum resultado encontrado.', { exact: true })).toBeVisible();
  await search(page, 'olt-interna 0/1/8', /^OLT-INTERNA · 0\/1\/8/);
  const details = inspector(page);
  await expect(details.getByRole('heading', { name: '0/1/8', exact: true })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Localizar no mapa' })).toHaveCount(0);
  const grip = details.getByRole('separator', { name: 'Redimensionar detalhes' });
  await grip.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(grip).toHaveAttribute('aria-valuenow', '394');
  const initial = (await details.boundingBox())!;
  const handle = (await grip.boundingBox())!;
  await page.mouse.move(handle.x + 4, handle.y + 80);
  await page.mouse.down();
  await page.mouse.move(handle.x - 50, handle.y + 80, { steps: 4 });
  await page.mouse.up();
  expect((await details.boundingBox())!.width).toBeGreaterThan(initial.width + 30);
  await details.getByLabel('Filtrar vínculos').fill('não existe');
  await expect(details.getByText('Nenhum vínculo corresponde à busca.')).toBeVisible();
  await details.getByRole('button', { name: 'Fechar detalhes' }).click();
  await expect(details).toHaveCount(0);
});

test('no celular o painel cabe na tela e abre o ambiente existente do POP', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await mock(page);
  await search(page, 'pop-teste', /^POP-TESTE/);
  const details = inspector(page);
  const box = (await details.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect(details.getByRole('separator')).toBeHidden();
  await details.getByRole('button', { name: 'Abrir ambiente do POP' }).click();
  await expect(page.getByRole('region', { name: 'Ambiente do POP POP-TESTE' })).toBeVisible();
  await page.getByRole('button', { name: 'Explorar vínculos no mapa' }).click();
  await expect(details.getByRole('heading', { name: 'POP-TESTE', exact: true })).toBeVisible();
  if (process.env.SOUL_INSPECTOR_SCREENSHOT) await page.screenshot({ path: process.env.SOUL_INSPECTOR_SCREENSHOT });
});
