import { expect, test, type Page } from '@playwright/test';

const point = (longitude = -38.1) => ({ type: 'Point', coordinates: [longitude, -4.5] });
const line = { type: 'LineString', coordinates: [[-38.102, -4.5], [-38.097, -4.5]] };
const pop = { id: 8, code: 'POP-TESTE', name: 'POP de teste', city: 'Município A', geometry: point() };
const asset = (id: number, kind: string, lon: number) => ({
  id, kind, site_id: pop.id, code: `FICTICIO-${id}`, name: kind, geometry: point(lon),
});
const inventory = {
  sites: [pop], assets: [asset(1, 'switch', -38.102), asset(2, 'cto', -38.101),
    asset(3, 'splice', -38.1005), asset(4, 'pole', -38.1005)],
  customers: [{ id: 5, code: 'ASSINANTE-FICTICIO', name: 'Cliente teste', geometry: point(-38.099) }],
  cables: [{ id: 11, code: 'CABO-TESTE', name: 'Cabo teste', geometry: line }],
  backbone: [{ id: 12, code: 'BB-TESTE', capacity_bps: 1e9, geometry: line }],
  fibers: [{ id: 31, cable_id: 11 }, { id: 32, cable_id: 11 }], ports: [], links: [], ctos: [], services: [], equipment_templates: [], cable_templates: [],
};
const frame = () => {
  const now = Date.now() / 1000;
  return {
    type: 'snapshot', generated_at: now, sites: [pop], olts: [], ports: [], onus: [], ctos: [],
    alarms: [
      { id: 'a', asset_id: 1, name: 'Problema sintético', opened_at: now - 10, severity: 4 },
      { id: 'a', asset_id: 1, name: 'Repetido', opened_at: now - 10, severity: 4 },
      { id: 'b', asset_id: null, name: 'Sem equipamento', opened_at: now - 10, severity: 4 },
    ],
    backbone: [], asset_states: {}, asset_sites: { 1: pop.id }, scope_assets: {}, scope_cables: {},
    radius: 'disabled', zabbix: { state: 'fresh', mode: 'live', last_success: now }, sessions: [],
  };
};
async function openMap(page: Page) {
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  let send = (_value: object) => {};
  await page.routeWebSocket('**/api/v1/noc/stream', socket => { send = (value: object) => socket.send(JSON.stringify(value)); send(frame()); });
  await page.goto('/');
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false');
  await expect.poll(awaitIds(page, 'noc-nodes')).toContain('site:8');
  return (value: object) => send(value);
}
async function zoom(page: Page, zoom: number) {
  await page.evaluate(zoom => {
    const map = (window as any).__soulMap;
    map.jumpTo({ center: [-38.1, -4.5], zoom });
  }, zoom);
}
function awaitIds(page: Page, id: string) {
  return () => page.evaluate(async id => {
    const layer = (window as any).__soulMap?.getSource(id);
    return layer ? (await layer.getData()).features.map((feature: { id: string }) => feature.id).sort() : [];
  }, id);
}

test('mostra POP e backbone, desenha rede externa conforme zoom e respeita camadas manuais', async ({ page }) => {
  await openMap(page);
  await zoom(page, 10);
  const control = page.getByRole('button', { name: 'Zoom inteligente' });
  await page.getByRole('switch', { name: 'Clientes' }).check();
  await expect.poll(awaitIds(page, 'noc-nodes')).toContain('customer:5');
  await control.click();
  await expect(page.getByText('Panorama', { exact: true })).toBeVisible();
  await expect.poll(awaitIds(page, 'noc-nodes')).toEqual(['site:8']);
  await expect.poll(awaitIds(page, 'noc-links')).toEqual(['backbone:12']);
  await zoom(page, 14);
  await expect(page.getByText('Rede externa', { exact: true })).toBeVisible();
  await expect.poll(awaitIds(page, 'noc-nodes')).toEqual(['asset:2', 'asset:3', 'site:8']);
  await expect.poll(awaitIds(page, 'noc-links')).toEqual(['backbone:12', 'cable:11']);
  await page.getByRole('switch', { name: 'CTOs' }).uncheck();
  await zoom(page, 18);
  await expect(page.getByText('Detalhe', { exact: true })).toBeVisible();
  await expect.poll(awaitIds(page, 'noc-nodes')).toEqual(['asset:1', 'asset:3', 'asset:4', 'site:8']);
  await expect.poll(() => page.evaluate(() => {
    const map = (window as any).__soulMap;
    return [map.getLayoutProperty('noc-fiber-count', 'visibility'), map.hasImage('registered-fo-2')];
  })).toEqual(['visible', true]);
  await control.click();
  await expect.poll(awaitIds(page, 'noc-nodes')).toContain('customer:5');
  await expect(page.getByRole('switch', { name: 'CTOs' })).not.toBeChecked();
});

test('conta somente alarmes ao vivo, deduplica e não converte leitura vencida em zero', async ({ page }) => {
  const send = await openMap(page);
  await zoom(page, 10);
  await page.getByRole('button', { name: 'Zoom inteligente' }).click();
  await page.getByText('Alarmes ativos no recorte: 2').click();
  await expect(page.getByText('Município A: 1')).toBeVisible();
  await expect(page.getByText('POP-TESTE: 1')).toBeVisible();
  await expect(page.getByText('1 sem POP visível no mapa')).toBeVisible();
  await expect.poll(awaitIds(page, 'noc-zoom-alarms')).toEqual(['site:8']);
  if (process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({ path: process.env.SOUL_VISUAL_SCREENSHOTS + '/zoom.png' });
  send({ ...frame(), generated_at: Date.now() / 1000 - 32 });
  await expect(page.getByText('Alarmes · leituras vencidas', { exact: true })).toBeVisible();
  await expect.poll(awaitIds(page, 'noc-zoom-alarms')).toEqual([]);
  send({ ...frame(), zabbix: { mode: 'demo', state: 'fresh', last_success: Date.now() / 1000 } });
  await expect(page.getByText('Demonstração · alarmes simulados não contabilizados')).toBeVisible();
  send({ ...frame(), alarms: [] });
  await expect(page.getByText('Alarmes ativos no recorte: 0')).toBeVisible();
  send({ ...frame(), zabbix: { mode: 'live', state: 'unavailable', last_success: null } });
  await expect(page.getByText('Alarmes · telemetria indisponível')).toBeVisible();
});
