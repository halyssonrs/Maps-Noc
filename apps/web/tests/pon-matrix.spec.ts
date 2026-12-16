import { expect, test } from '@playwright/test';
import type { HostDetails, Status } from '../src/monitoring';
import type { Inventory, Port } from '../src/inventory';
import type { Snapshot } from '../src/noc';
import { indexPonMatrix, mappedPonPower, monitoredHost, onuCounters, ponCard, ponMatrixSnapshot } from '../src/ponMatrixModel';

const geometry = (lon: number) => ({ type: 'Point', coordinates: [lon, -4] });
const site = { id: 3, code: 'POP-FICTÍCIO', name: 'POP de teste', city: 'Cidade de teste', geometry: geometry(-38) };
const port = (id: number, asset_id: number, label: string, kind: 'pon' | 'optical', direction: 'in' | 'out', key?: string) => ({
  id, asset_id, label, kind, direction, editor_fiber_id: null,
  zabbix_item_key: key ?? null, zabbix_metric_role: key ? 'tx_power' : null, zabbix_max_age_seconds: 100,
}) as Port;
const pon = port(4, 5, '0/1/8', 'pon', 'out', 'optical.tx[0/1/8]');
const other = port(40, 5, '0/1/10', 'pon', 'out');
const inventory = {
  sites: [site], assets: [
    { id: 5, kind: 'olt', code: 'OLT-FICTÍCIA', name: 'OLT de teste', site_id: 3, geometry: null },
    { id: 6, kind: 'cto', code: 'CTO-TESTE', name: 'CTO de teste', site_id: 3, geometry: geometry(-38.01) },
    { id: 7, kind: 'ont', code: 'ONU-TESTE', name: 'ONU de teste', site_id: 3, geometry: null },
    { id: 8, kind: 'ont', code: 'ONU-AFETADA', name: 'ONU de teste 2', site_id: 3, geometry: null },
  ],
  ports: [other, pon, port(10, 6, 'IN', 'optical', 'in'), port(11, 6, 'OUT-1', 'optical', 'out'), port(12, 7, 'IN', 'optical', 'in'),
    port(13, 6, 'OUT-2', 'optical', 'out'), port(14, 8, 'IN', 'optical', 'in')],
  ctos: [{ id: 6, capacity: 8, registered: 2, occupied: 2, available: 6 }],
  backbone: [], fibers: [], cables: [], services: [], customers: [], equipment_templates: [], cable_templates: [],
  links: [[4, 10], [10, 11], [11, 12], [11, 13], [13, 14]]
    .filter(([up, down]) => up !== 11 || down !== 13)
    .map(([up, down], id) => ({ id: id + 1, kind: 'patch', upstream_port_id: up, downstream_port_id: down, fiber_id: null, continuous: false })),
} as unknown as Inventory;
const checkpoint = (now: number) => ({ mode: 'live', last_success: now - 3, last_attempt: now - 3, failure: null, refresh_requested: false }) as const;
const snapshotAt = (now: number): Snapshot => ({
  type: 'snapshot', generated_at: now - 2, zabbix: { mode: 'live', last_success: now - 3, state: 'fresh' },
  sites: [site], olts: [{ id: 5, code: 'OLT-FICTÍCIA', site_id: 3, state: 'online' }],
  ports: [{ id: 4, olt_id: 5, label: pon.label, state: 'affected' }], onus: [], ctos: [],
  asset_states: { 7: 'online', 8: 'affected' }, asset_sites: {}, scope_assets: {}, scope_cables: {},
  radius: 'disabled', alarms: [], backbone: [], sessions: [],
});
const hostAt = (now: number): HostDetails => ({
  host: { id: 'lab-1', name: 'Host sintético', code: 'LAB', monitored: true, group_ids: [], templates: [] },
  binding: { asset_id: 5, asset_code: 'OLT-FICTÍCIA' }, vendor: null, status: 'online', observed_at: now - 2,
  sync: checkpoint(now), problems: [],
  items: [{ id: 'tx', key: pon.zabbix_item_key!, name: 'TX sintético', units: 'dBm', active: true, supported: true, sample_at: now - 2, value: '3.2' }],
  telemetry: [
    { metric: 'onu_online', target: pon.label, quality: 'fresh', sample_at: now - 2, value: 4, item_key: 'online' },
    { metric: 'onu_offline', target: pon.label, quality: 'fresh', sample_at: now - 2, value: 0, item_key: 'offline' },
  ],
});

test('matriz usa a topologia cadastrada e nunca transforma afetação em ONU offline', () => {
  const index = indexPonMatrix(inventory);
  expect(index.byOlt.get(5)?.map(row => row.id)).toEqual([4, 40]);
  const live = ponMatrixSnapshot(snapshotAt(1000), 'live', 1000);
  const branch = index.byPon.get(4);
  expect(ponCard(pon, branch, live)).toMatchObject({
    state: 'affected', known: 1, online: 1, offline: 0, unknown: 0, ctos: 1, capacity: { known: 1, occupied: 2, total: 8 },
  });
  expect(ponCard(pon, branch, ponMatrixSnapshot(snapshotAt(1000), 'unavailable', 1000))).toMatchObject({
    state: 'unavailable', online: null, offline: null, unknown: 1,
  });
  expect(ponCard(pon, branch, ponMatrixSnapshot({ ...snapshotAt(1000), asset_states: { 7: 'affected' } }, 'live', 1000))).toMatchObject({
    online: null, offline: null, unknown: 1,
  });
  const demo = snapshotAt(1000);
  demo.zabbix.mode = 'demo';
  expect(ponMatrixSnapshot(demo, 'live', 1000)).toBeNull();
  expect(ponMatrixSnapshot(snapshotAt(1000), 'live', 1030)).toBeNull();
  expect(ponCard({ ...pon, label: 'Diferente' }, branch, live).state).toBe('unavailable');
});

test('contagens e potência exigem correspondência, validade e fonte reais', () => {
  const data = hostAt(1000);
  expect(onuCounters(data, 'lab-1', pon, 1000)).toEqual({ online: 4, offline: 0 });
  expect(onuCounters(data, 'lab-1', other, 1000)).toEqual({ online: null, offline: null });
  expect(mappedPonPower(data, 'lab-1', pon, 1000)).toEqual({ direction: 'TX', dbm: 3.2, observedAt: 998 });
  expect(mappedPonPower(data, 'lab-1', pon, 1100)).toBeNull();
  expect(mappedPonPower({ ...data, items: [...data.items, ...data.items] }, 'lab-1', pon, 1000)).toBeNull();
  expect(mappedPonPower({ ...data, items: data.items.map(row => ({ ...row, units: 'dB' })) }, 'lab-1', pon, 1000)).toBeNull();
  expect(mappedPonPower({ ...data, sync: { ...data.sync, mode: 'demo' } }, 'lab-1', pon, 1000)).toBeNull();
  expect(mappedPonPower(data, null, pon, 1000)).toBeNull();
  const status: Status = { sync: checkpoint(1000), assets: [{ asset_id: 5, host_id: 'lab-1', status: 'online', observed_at: 998 }] };
  expect(monitoredHost(status, 5, 1000)).toBe('lab-1');
  expect(monitoredHost({ ...status, sync: { ...status.sync, failure: 'incompleto' } }, 5, 1000)).toBeNull();
});

test('abre a matriz da OLT, mostra dBm real mapeado e recorta o mapa pela PON', async ({ page }) => {
  const mockedAt = Date.now() / 1000;
  const status: Status = { sync: checkpoint(mockedAt), assets: [{ asset_id: 5, host_id: 'lab-1', status: 'online', observed_at: mockedAt - 2 }] };
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({ json: status }));
  await page.route('**/api/v1/monitoring/hosts/lab-1*', route => route.fulfill({ json: hostAt(mockedAt) }));
  await page.route('**/api/v1/noc/reports/management?*', route => route.fulfill({ json: { pons: [{ pon_id: 4, olt_id: 5, site_id: 3, registered_onus: 1 }] } }));
  await page.routeWebSocket('**/api/v1/noc/stream', ws => ws.send(JSON.stringify(snapshotAt(mockedAt))));
  await page.goto('/');
  const opener = page.getByRole('navigation', { name: 'Menu principal' }).getByRole('button', { name: 'Painel visual das OLTs', exact: true });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Painel visual das OLTs' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /^PON 0\/1\/8/ }).click();
  const detail = dialog.getByRole('region', { name: 'Detalhes da PON selecionada' });
  await expect(detail.getByText('TX 3,2 dBm', { exact: true })).toBeVisible();
  await expect(detail.getByText('1', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Ocupação CTO: 2/8', { exact: true })).toBeVisible();
  if (process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({ path: process.env.SOUL_VISUAL_SCREENSHOTS + '/matriz-olt.png' });
  await dialog.getByRole('button', { name: 'Ver CTOs da PON 0/1/8 no mapa', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('main', { name: 'Mapa da rede' })).toBeVisible();
});
