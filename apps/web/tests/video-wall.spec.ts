import { expect, test, type Page } from '@playwright/test';
import type { GeoJSONSource, Map } from 'maplibre-gl';
import type { Snapshot } from '../src/noc';

const site = { id: 91, code: 'POP-VALIDAÇÃO', name: 'POP de validação', city: null };
const point = { type: 'Point', coordinates: [-46.63, -23.55] };
const line = { type: 'LineString', coordinates: [[-46.631, -23.549], [-46.63, -23.55]] };
const inventory = {
  sites: [{ ...site, geometry: point }], customers: [{ id: 92, code: 'ASSINANTE-RESERVADO', geometry: point }],
  assets: [], ports: [], cables: [], fibers: [], links: [], services: [], ctos: [], equipment_templates: [],
  cable_templates: [], backbone: [{ id: 9, code: 'BB-TESTE', capacity_bps: 100e9, geometry: line }],
};
const snapshot = (now: number, mode: 'live' | 'demo' = 'live'): Snapshot => ({
  type: 'snapshot', generated_at: now, sites: [site], olts: [], ports: [], onus: [], ctos: [],
  asset_states: {}, asset_sites: {}, scope_assets: {}, scope_cables: {},
  alarms: [{ id: '1', name: 'CLIENTE-EM-TEXTO-DO-ALARME', asset_id: null, host_name: 'HOST-TESTE',
    severity: 5, opened_at: now - 10, acknowledged: false }],
  localization: { mode, quality: 'ok', results: [], unmapped_service_count: 0 },
  incidents: [{ id: 1, olt_id: 3, pon_id: 4, opened_at: now - 10, resolved_at: null, mode, affected_onus: 3,
    olt: 'OLT-TESTE', pon: '1/2', ctos: [], candidates: [], confidence: 'low', site_code: site.code,
    telegram: { opening: null, recovery: null } }],
  backbone: [{ id: 9, code: 'BB-TESTE', site_a: site.id, site_z: null, rx_bps: 0, tx_bps: 88e9,
    capacity_bps: 100e9, traffic_expires_at: now + 12, state: 'high',
    mapping: { host_id: '1', rx_key: 'rx', tx_key: 'tx', unit: 'bps', max_age_seconds: 180 } }],
  zabbix: { mode, last_success: now - 2, state: 'fresh' }, radius: 'disabled',
  sessions: [{ customer_id: 92, pon_id: null, state: 'offline' }],
});

async function mockInventory(page: Page) {
  await page.route('**/api/v1/inventory', r => r.fulfill({ json: inventory }));
  await page.route('**/api/v1/monitoring/status', r => r.fulfill({ status: 503, json: {} }));
  await page.route('**/api/v1/netbox/periodic', r => r.fulfill({ status: 404, json: {} }));
}
async function openWall(page: Page) {
  await page.getByRole('button', { name: 'Videowall', exact: true }).click();
  return page.getByRole('main', { name: 'Videowall da rede' });
}
const customerNodes = (page: Page) => page.evaluate(async () => {
  const map = (window as unknown as { __soulMap?: Map }).__soulMap;
  const nodes = await map?.getSource<GeoJSONSource>('noc-nodes')?.getData();
  return nodes?.type === 'FeatureCollection' ? nodes.features.filter(f => f.properties?.kind === 'customer').length : -1;
});

test('usa a mesma sessão NOC e mapa, sem assinantes ou métricas vencidas/fictícias', async ({ page }) => {
  await page.clock.install();
  await mockInventory(page);
  let connections = 0;
  let push: ((data: Snapshot | { type: 'unavailable' }) => void) | undefined;
  const now = await page.evaluate(() => Date.now() / 1000);
  await page.routeWebSocket('**/api/v1/noc/stream', socket => {
    connections++;
    push = data => socket.send(JSON.stringify(data));
    push(snapshot(now));
  });
  await page.goto('/');
  const customerLayer = page.getByRole('switch', { name: 'Clientes' });
  await customerLayer.check();
  await expect.poll(() => customerNodes(page)).toBe(1);
  await page.evaluate(() => {
    const state = window as unknown as { __soulMap: Map; wallTestMap?: Map };
    state.wallTestMap = state.__soulMap;
  });
  const wall = await openWall(page);
  await expect(wall.getByText('Zabbix ao vivo')).toBeVisible();
  await expect(wall.getByText('OLT-TESTE · PON 1/2')).toBeVisible();
  const sampleAt = await page.evaluate(() => Date.now() / 1000);
  push?.(snapshot(sampleAt));
  await expect(wall.getByText('88%')).toBeVisible();
  await expect(wall.getByText('RX 0 Mb/s · TX 88 Gb/s · Cap. 100 Gb/s')).toBeVisible();
  await expect(wall.getByText('CLIENTE-EM-TEXTO-DO-ALARME')).toHaveCount(0);
  await expect.poll(() => customerNodes(page)).toBe(0);
  expect(connections).toBe(1);
  expect(await page.evaluate(() => {
    const state = window as unknown as { __soulMap?: Map; wallTestMap?: Map };
    return Boolean(state.__soulMap && state.__soulMap === state.wallTestMap);
  })).toBe(true);
  await page.clock.fastForward(13_000);
  await expect(wall.getByText('88%')).toHaveCount(0);
  await expect(wall.getByText('Nenhum enlace com RX e TX válidos.')).toBeVisible();
  await page.clock.fastForward(18_000);
  await expect(wall.getByText('Leituras vencidas', { exact: true })).toBeVisible();
  await expect(wall.getByText('OLT-TESTE · PON 1/2')).toHaveCount(0);
  push?.(snapshot(sampleAt + 31, 'demo'));
  await expect(wall.getByText('Dados fictícios; sem indicadores operacionais.')).toBeVisible();
  await expect(wall.getByText('88%')).toHaveCount(0);
  push?.({ type: 'unavailable' });
  push?.({ ...snapshot(sampleAt + 31), zabbix: { mode: 'live', last_success: null, state: 'unavailable' } });
  await expect(wall.getByText('Telemetria indisponível', { exact: true })).toBeVisible();
  await wall.getByRole('button', { name: 'Sair do videowall' }).click();
  await expect.poll(() => customerNodes(page)).toBe(1);
});

test('personaliza layout, preserva apenas preferências e distingue cobertura insuficiente', async ({ page }) => {
  await mockInventory(page);
  let queries = 0;
  await page.routeWebSocket('**/api/v1/noc/stream', socket => {
    socket.send(JSON.stringify(snapshot(Date.now() / 1000)));
  });
  await page.route('**/api/v1/noc/reports/management?*', route => {
    queries++;
    expect(new URL(route.request().url()).search).toBe('?days=7&site_id=91');
    return route.fulfill({ json: {
      source: 'live', until: Date.now() / 1000,
      sites: [{ site_id: 91, availability_percent: null, coverage_percent: 0 }],
    } });
  });
  await page.goto('/');
  let wall = await openWall(page);
  await wall.getByLabel('POP do videowall').selectOption('91');
  await expect(wall.getByText(/Cobertura insuficiente/)).toBeVisible();
  expect(queries).toBe(1);
  await wall.getByRole('button', { name: 'Personalizar' }).click();
  await wall.getByLabel('Posição dos cartões').selectOption('bottom');
  await wall.getByRole('checkbox', { name: 'Tráfego do backbone' }).uncheck();
  await expect(wall).toHaveAttribute('data-layout', 'bottom');
  await expect(wall.getByRole('region', { name: 'Tráfego do backbone' })).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('soul.maps.videowall.v1')!));
  expect(stored).toEqual({ layout: 'bottom', alarms: true, availability: true, backbone: false });
  await page.reload();
  wall = await openWall(page);
  await expect(wall).toHaveAttribute('data-layout', 'bottom');
  await expect(wall.getByLabel('POP do videowall')).toHaveValue('');
  await expect(wall.getByRole('region', { name: 'Tráfego do backbone' })).toHaveCount(0);
  expect(queries).toBe(1);
});

test('abre painel utilizável no celular e opção de tela cheia', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockInventory(page);
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.send(JSON.stringify(snapshot(Date.now() / 1000))));
  await page.goto('/');
  const menu = page.getByRole('button', { name: 'Mostrar menu principal', exact: true });
  if (await menu.isVisible()) await menu.click();
  const wall = await openWall(page);
  await expect(wall.getByTestId('map-canvas')).toBeVisible();
  await expect(wall.getByRole('heading', { name: 'Alarmes e incidentes' })).toBeVisible();
  await expect(wall.getByRole('button', { name: 'Sair do videowall' })).toBeInViewport();
  expect(await wall.evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SOUL_WALL_SCREENSHOT) await page.screenshot({ path: process.env.SOUL_WALL_SCREENSHOT });
  await wall.getByRole('button', { name: 'Tela cheia' }).click();
  await expect(wall.getByRole('button', { name: 'Janela', exact: true }).or(wall.getByText(/navegador bloqueou/))).toBeVisible();
  await wall.getByRole('button', { name: 'Sair do videowall' }).click();
  await expect(wall).toHaveCount(0);
});
