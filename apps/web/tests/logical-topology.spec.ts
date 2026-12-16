import { expect, test } from '@playwright/test';
import type { Asset, CableRecord, Inventory, Port } from '../src/inventory';
import type { Backbone, Snapshot } from '../src/noc';
import { freshTopologySnapshot, topologyData, topologyLayout, topologyTraffic } from '../src/logicalTopologyModel';

const asset = (id: number, kind: Asset['kind'], site_id: number | null) => ({
  id, kind, site_id, code: `${kind}-${id}`, name: kind,
} as Asset);
const port = (id: number, asset_id: number) => ({ id, asset_id, label: `LOGICAL-${id}` } as Port);
const cable = (id: number, origin_asset_id: number, destination_asset_id: number) => ({ id, code: `CABO-${id}`, origin_asset_id, destination_asset_id } as CableRecord);
const backbone: Backbone = { id: 77, code: 'BACKBONE-FICTICIO', site_a: 1, site_z: 2, state: 'online',
  rx_bps: 8e8, tx_bps: 1e8, capacity_bps: 1e9, traffic_expires_at: 1020,
  mapping: { host_id: 'ficticio', rx_key: 'rx', tx_key: 'tx', unit: 'bps', max_age_seconds: 60 } };
const inventory = {
  sites: [{ id: 1, code: 'POP-1', name: 'Alfa' }, { id: 2, code: 'POP-2', name: 'Beta' }],
  assets: [asset(3, 'olt', 1), asset(4, 'dio', 1), asset(5, 'cto', null), asset(6, 'router', 2), asset(7, 'ont', 1), asset(8, 'switch', 2)],
  ports: [port(31, 3), port(32, 3), port(41, 4), port(42, 4), port(51, 5), port(61, 6), port(81, 8), port(71, 7)],
  cables: [cable(100, 4, 5), cable(101, 5, 6)],
  fibers: [{ id: 1000, cable_id: 100, strand: 1 }],
  links: [
    { id: 2, upstream_port_id: 31, downstream_port_id: 41, kind: 'patch', fiber_id: null },
    { id: 3, upstream_port_id: 32, downstream_port_id: 42, kind: 'patch', fiber_id: null },
    { id: 4, upstream_port_id: 42, downstream_port_id: 51, kind: 'fiber', fiber_id: 1000 },
    { id: 5, upstream_port_id: 61, downstream_port_id: 81, kind: 'patch', fiber_id: null },
    { id: 6, upstream_port_id: 51, downstream_port_id: 71, kind: 'patch', fiber_id: null },
    { id: 7, upstream_port_id: 32, downstream_port_id: 61, kind: 'fiber', fiber_id: 9900 },
  ],
  backbone: [backbone],
  customers: [{ id: 800, code: 'CLIENTE-PRIVADO' }],
} as unknown as Inventory;

test('separa inventário físico de continuidade e não exibe clientes', () => {
  const graph = topologyData(inventory, [backbone, { ...backbone, id: 78 }]);
  expect(graph.scope(null).map(row => row.key)).toEqual(['site:1', 'site:2']);
  expect(graph.scope(1).map(row => row.key).sort()).toEqual(['asset:3', 'asset:4', 'asset:5', 'asset:6', 'site:1']);
  expect(graph.scope(2).some(row => row.id === 8)).toBeTruthy();
  expect(graph.nodes.has('asset:7')).toBeFalsy();
  expect(graph.nodes.has('customer:800')).toBeFalsy();
  expect(graph.edges.has('cable:100')).toBeTruthy();
  expect(graph.edges.get('cable:100')?.connections).toEqual([]);
  expect(graph.edges.get('ports:asset:3>asset:4')?.connections).toHaveLength(2);
  expect(graph.edges.get('fiber:100:asset:4>asset:5')?.connections.map(row => row.strands)).toEqual([1]);
  expect(graph.edges.has('ports:asset:3>asset:6')).toBeFalsy();
  expect(graph.edges.has('backbone:77')).toBeTruthy();
  expect(graph.edges.has('backbone:78')).toBeFalsy();
  expect(topologyLayout(graph.scope(1), false).coords.size).toBe(5);
});
test('telemetria expira, não confunde indisponível com zero e requer Zabbix ao vivo', () => {
  const now = 1000;
  const snapshot = { generated_at: 999, zabbix: { last_success: 980, mode: 'live', state: 'fresh' } } as Snapshot;
  expect(freshTopologySnapshot(snapshot, 'live', now)).toBeTruthy();
  expect(freshTopologySnapshot(snapshot, 'connecting', now)).toBeFalsy();
  expect(freshTopologySnapshot(snapshot, 'live', now + 30)).toBeFalsy();
  expect(freshTopologySnapshot({ ...snapshot, zabbix: { ...snapshot.zabbix, mode: 'demo' } }, 'live', now)).toBeFalsy();
  expect(topologyTraffic(backbone, now)).toEqual({ rx: 8e8, tx: 1e8, load: .8 });
  expect(topologyTraffic(backbone, now + 20)).toBeNull();
  expect(topologyTraffic({ ...backbone, rx_bps: null }, now)).toBeNull();
  expect(topologyTraffic({ ...backbone, tx_bps: 0, rx_bps: 0 }, now)).toEqual({ rx: 0, tx: 0, load: 0 });
  expect(topologyTraffic({ ...backbone, mapping: null }, now)).toBeNull();
});

test('abre o POP e as portas registradas, destaca falha PON e expira tráfego no diagrama', async ({ page }) => {
  await page.clock.install();
  const now = Math.floor(Date.now() / 1000);
  const initial: Snapshot = {
    type: 'snapshot', generated_at: now, sites: [], olts: [],
    ports: [{ id: 31, olt_id: 3, label: 'LOGICAL-31', state: 'offline' }],
    onus: [], ctos: [], alarms: [], sessions: [], asset_states: { 3: 'affected' }, asset_sites: {},
    scope_assets: {}, scope_cables: {}, zabbix: { last_success: now, mode: 'live', state: 'fresh' },
    radius: 'disabled', backbone: [{ ...backbone, traffic_expires_at: now + 20 }],
  };
  const geometry = { type: 'LineString', coordinates: [[-46.64, -23.53], [-46.65, -23.54]] };
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: {
    ...inventory,
    sites: inventory.sites.map(row => ({ ...row, notes: '', geometry: null })),
    assets: inventory.assets.map(row => ({ ...row, geometry: null })),
    ports: inventory.ports.map(row => ({ ...row, kind: row.id === 31 ? 'pon' : 'optical' })),
    cables: inventory.cables.map(row => ({ ...row, geometry, route_m: 100, reserve_m: 0, pole_ids: [], name: row.code })),
    backbone: [{ ...backbone, geometry }],
    customers: [], ctos: [], services: [], equipment_templates: [], cable_templates: [],
  } }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.send(JSON.stringify(initial)));
  await page.goto('/');
  const opener = page.getByRole('navigation', { name: 'Menu principal' }).getByRole('button', { name: 'Topologia interativa', exact: true });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Topologia interativa' });
  const pulse = dialog.locator('.logical-topology-pulse');
  await expect(pulse).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(pulse).toHaveCSS('animation-name', 'none');
  await dialog.getByRole('button', { name: /^POP-1/ }).click();
  await dialog.getByRole('button', { name: /Backbone · BACKBONE-FICTICIO/ }).click();
  await expect(dialog.getByText('RX 800 Mbps · TX 100 Mbps · carga 80%')).toBeVisible();
  await dialog.getByLabel('Escopo').selectOption('1');
  await dialog.getByRole('button', { name: /^olt-3.*Afetado/ }).click();
  await expect(dialog.getByRole('button', { name: /LOGICAL-31.*Offline/ })).toBeVisible();
  if (process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({ path: process.env.SOUL_VISUAL_SCREENSHOTS + '/topologia.png' });
  await dialog.getByLabel('Escopo').selectOption('');
  await dialog.getByRole('button', { name: /^POP-1/ }).click();
  await dialog.getByRole('button', { name: /Backbone · BACKBONE-FICTICIO/ }).click();
  await page.clock.fastForward(31_000);
  await expect(dialog.getByText('Tráfego sem confirmação atual.')).toBeVisible();
  await expect(pulse).toHaveCount(0);
  await dialog.getByLabel('Escopo').selectOption('1');
  await dialog.getByRole('textbox', { name: 'Buscar na topologia' }).fill('olt-3');
  await expect(dialog.getByRole('button', { name: /^cto-5/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: /^olt-3/ }).click();
  await expect(dialog.getByRole('button', { name: /LOGICAL-31.*Sem confirmação/ })).toBeVisible();
  await dialog.getByRole('button', { name: /Portas conectadas/ }).click();
  await expect(dialog.getByText(/olt-3 · LOGICAL-31 ↔ dio-4 · LOGICAL-41/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});
