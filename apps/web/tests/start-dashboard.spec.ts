import { expect, test } from '@playwright/test';
import type { Inventory } from '../src/inventory';
import type { Snapshot } from '../src/noc';
import { dashboardInventory, dashboardLive, parseStartPreferences, startCards } from '../src/startDashboardModel';

const site = { id: 1, code: 'POP-A', name: 'POP de teste', city: 'Cidade', geometry: null, notes: '' };
const other = { ...site, id: 2, code: 'POP-B' };
const inventory = {
  sites: [site, other], assets: [
    { id: 3, kind: 'olt', site_id: 1, code: 'OLT-A', name: 'OLT A', geometry: null },
    { id: 4, kind: 'cto', site_id: 1, code: 'CTO-A', name: 'CTO A', geometry: null },
    { id: 5, kind: 'cto', site_id: 1, code: 'CTO-B', name: 'CTO B', geometry: null },
    { id: 7, kind: 'olt', site_id: 2, code: 'OLT-B', name: 'OLT B', geometry: null },
  ],
  ports: [{ id: 10, kind: 'pon', asset_id: 3, label: '0/1/1' }, { id: 11, kind: 'pon', asset_id: 7, label: '0/1/2' }],
  ctos: [{ id: 4, capacity: 16, occupied: 14, registered: 16, available: 2 },
    { id: 5, capacity: null, occupied: 44, registered: 44, available: null }],
  backbone: [{ id: 99, code: 'BB-A', capacity_bps: 1e9, geometry: { type: 'LineString', coordinates: [[-38, -4], [-38.001, -4.001]] } }],
  cables: [], fibers: [], services: [], links: [], customers: [], equipment_templates: [], cable_templates: [],
} as unknown as Inventory;
const sample = (now: number): Snapshot => ({
  type: 'snapshot', generated_at: now, sites: [site, other], olts: [], onus: [], ctos: [], alarms: [], sessions: [],
  asset_states: {}, asset_sites: {}, scope_assets: {}, scope_cables: {}, radius: 'disabled',
  zabbix: { mode: 'live', state: 'fresh', last_success: now - 3 },
  ports: [{ id: 10, olt_id: 3, state: 'offline', label: '0/1/1' }, { id: 11, olt_id: 999, state: 'online', label: '0/1/2' }],
  incidents: [
    { id: 22, olt_id: 3, pon_id: 10, opened_at: now - 100, resolved_at: null, mode: 'live', affected_onus: 4,
      olt: 'OLT-A', pon: '0/1/1', ctos: [], confidence: 'low', candidates: [], telegram: { opening: null, recovery: null } },
    { id: 23, olt_id: 3, pon_id: 10, opened_at: now - 200, resolved_at: null, mode: 'demo', affected_onus: 2,
      olt: 'OLT-A', pon: '0/1/1', ctos: [], confidence: 'low', candidates: [], telegram: { opening: null, recovery: null } },
  ],
  backbone: [{ id: 99, code: 'BB-A', site_a: 1, site_z: 2, capacity_bps: 1e9, rx_bps: 0, tx_bps: 8e8,
    traffic_expires_at: now + 10, state: 'high', mapping: { host_id: '1', rx_key: 'rx', tx_key: 'tx', unit: 'bps', max_age_seconds: 180 } }],
});

test('rejeita preferências desconhecidas e preserva todos os cartões válidos', () => {
  expect(parseStartPreferences({ order: ['capacity','invalid','capacity'], hidden: ['pons','invalid'], layout: 'stack' })).toEqual({
    order: ['capacity','pops','pons','backbone','incidents'], hidden: ['pons'], layout: 'stack',
  });
  expect(parseStartPreferences({ hidden: startCards })).toEqual({ order: startCards, hidden: [], layout: 'grid' });
});

test('combina estados, ocupação e tráfego apenas de identificadores e leituras registradas', () => {
  const now = 1900000000;
  const frame = sample(now);
  const data = dashboardInventory(inventory, frame);
  const live = dashboardLive(data, frame, now);
  expect(live.ponCounts).toEqual({ online: 0, offline: 1, affected: 0, unknown: 1 });
  expect(live.sites[0]).toMatchObject({ id: 1, affected: 1, observed: 1 });
  expect(live.sites[1]).toMatchObject({ id: 2, affected: 0, observed: 0, unknown: 1 });
  expect(live.links).toEqual([{ id: 99, code: 'BB-A', sites: [1, 2], rx: 0, tx: 8e8, load: .8 }]);
  expect(dashboardLive(data, frame, now + 10).links).toEqual([]);
  expect(dashboardLive(data, null, now).ponCounts.unknown).toBe(2);
  expect(data.mappedIncidents.map(row => row.id)).toEqual([22]);
  expect(data.capacity.map(row => row.total)).toEqual([16, null]);
});

test('personaliza o painel inicial e expira indicadores sem transformar ausência em zero', async ({ page }) => {
  await page.clock.install();
  await page.route('**/api/v1/inventory', r => r.fulfill({ json: inventory }));
  await page.route('**/api/v1/netbox/periodic', r => r.fulfill({ status: 404, json: {} }));
  await page.route('**/api/v1/monitoring/status', r => r.fulfill({ status: 503, json: {} }));
  const now = await page.evaluate(() => Date.now() / 1000);
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.send(JSON.stringify(sample(now))));
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: 'Painel inicial' });
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Painel inicial', exact: true }).click();
  const backbone = dialog.getByRole('region', { name: 'Utilização do backbone' });
  await expect(backbone.getByText('80%', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Capacidade das CTOs' }).locator('.start-dashboard-metric')).toContainText('14/16');
  if (process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({ path: process.env.SOUL_VISUAL_SCREENSHOTS + '/painel-inicial.png' });
  await dialog.getByLabel('POP do painel').selectOption('2');
  await expect(dialog.getByRole('region', { name: 'Saúde dos POPs' }).getByRole('button', { name: /POP-A/ })).toHaveCount(0);
  await expect(backbone.getByText('80%', { exact: true })).toBeVisible();
  await page.clock.fastForward(11_000);
  await expect(backbone.getByText('80%', { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Personalizar' }).click();
  await dialog.getByLabel('Layout do painel').selectOption('stack');
  await dialog.getByRole('checkbox', { name: 'Utilização do backbone' }).uncheck();
  await expect(backbone).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'Abrir ao iniciar neste navegador' }).check();
  await dialog.getByRole('button', { name: 'Fechar painel inicial' }).click();
  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.start-dashboard-grid')).toHaveAttribute('data-layout', 'stack');
  await expect(backbone).toHaveCount(0);
});
