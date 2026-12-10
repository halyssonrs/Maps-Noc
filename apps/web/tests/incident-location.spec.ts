import { expect, test } from '@playwright/test';

test('localiza somente o ramal candidato e revela as evidências no painel', async ({ page }) => {
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: {
    sites: [], assets: [], ports: [], fibers: [], links: [], services: [], customers: [], ctos: [], backbone: [],
    equipment_templates: [], cable_templates: [], cables: [
      { id: 20, code: 'RAMAL-TESTE', name: 'Suspeito', geometry: { type: 'LineString', coordinates: [[-46.61, -23.55], [-46.6, -23.56]] } },
      { id: 10, code: 'FEEDER-TESTE', name: 'Ainda atende outra CTO', geometry: { type: 'LineString', coordinates: [[-46.61, -23.55], [-46.62, -23.54]] } },
    ],
  } }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.send(JSON.stringify({
    type: 'snapshot', generated_at: 1767268800,
    sites: [], olts: [{ id: 1, code: 'OLT-TESTE', site_id: null, state: 'online' }],
    ports: [{ id: 101, olt_id: 1, label: 'PON 1', state: 'online' }], onus: [], ctos: [], alarms: [], backbone: [],
    asset_states: {}, asset_sites: {}, scope_assets: {}, scope_cables: { 10: [101], 20: [101] },
    radius: 'ok', zabbix: { last_success: null, state: 'unavailable' }, sessions: [],
    localization: { mode: 'demo', quality: 'ok', unmapped_service_count: 0, results: [
      { olt_id: 1, pon_id: 101, outcome: 'candidate', confidence: 'low', affected_onu_ids: [4, 5],
        affected_cto_ids: [11, 12], candidates: [{ cable_id: 20, scope: 'cable', fiber_ids: [] }],
        evidence: [{ source: 'RADIUS', kind: 'confirmed_stops_in_window', count: 2 }] },
    ] },
  })));
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC' }).click();
  const location = page.getByRole('region', { name: 'Localização de falhas' });
  await expect(location).toContainText('Trecho candidato · OLT-TESTE / PON 1');
  await expect(location).toContainText('RAMAL-TESTE');
  await location.getByText('Ver evidências', { exact: true }).click();
  await expect(location.getByText(/ONUs com encerramento PPPoE/)).toBeVisible();
  await location.getByRole('button', { name: 'Ver trechos no mapa' }).click();
  await expect.poll(() => page.evaluate(async () => {
    const map = (window as any).__soulMap;
    const data = await map.getSource('noc-suspects').getData();
    return data.features.map((feature: any) => feature.properties.cable);
  })).toEqual(['RAMAL-TESTE']);
  if (process.env.SOUL_INCIDENT_SCREENSHOT) await page.screenshot({ path: process.env.SOUL_INCIDENT_SCREENSHOT });
});

test('link de aviso abre um incidente recuperado e destaca o trecho salvo', async ({ page }) => {
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: {
    sites: [], assets: [], ports: [], fibers: [], links: [], services: [], customers: [], ctos: [], backbone: [],
    equipment_templates: [], cable_templates: [], cables: [
      { id: 21, code: 'RAMAL-RECUPERADO', name: 'Trecho anterior', geometry: { type: 'LineString', coordinates: [[-46.61, -23.55], [-46.6, -23.56]] } },
    ],
  } }));
  await page.route('**/api/v1/noc/incidents/123', route => route.fulfill({ json: {
    id: 123, olt_id: 1, pon_id: 11, opened_at: 1767268800, resolved_at: 1767269100, mode: 'live',
    affected_onus: 2, olt: 'OLT-TESTE', pon: '1', ctos: ['CTO-A'], confidence: 'medium',
    candidates: [{ cable_id: 21, code: 'RAMAL-RECUPERADO', scope: 'cable', fiber_ids: [] }],
    telegram: { opening: 'sent', recovery: 'sent' },
  } }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.send(JSON.stringify({
    type: 'snapshot', generated_at: 1767269200, sites: [], olts: [], ports: [], onus: [], ctos: [],
    alarms: [], backbone: [], sessions: [], asset_states: {}, asset_sites: {}, scope_assets: {}, scope_cables: {},
    radius: 'ok', zabbix: { last_success: 1767269190, state: 'fresh' },
  })));
  await page.goto('/?incidente=123');
  await expect(page.getByText('Incidente #123 · recuperado', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const map = (window as any).__soulMap;
    const result = await map.getSource('noc-suspects').getData();
    return result.features.map((feature: any) => [feature.properties.cable_id, feature.properties.archived_incident]);
  })).toEqual([[21, true]]);
});
