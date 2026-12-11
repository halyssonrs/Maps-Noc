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

test('usa coordenadas nos bastidores e destaca somente a CTO afetada e o cabo', async ({ page }) => {
  const point = (x: number, y: number) => ({ type: 'Point', coordinates: [x, y] });
  const cto = (id: number, x: number) => ({ id, name: 'CTO teste', code: `CTO-${id}`, kind: 'cto', geometry: point(x, -4.5), notes: '' });
  const customer = (id: number, x: number) => ({ id, name: 'Cliente teste', code: `CLI-${id}`, geometry: point(x, -4.501), notes: '' });
  const assets = [cto(11, -38.1), cto(12, -38.102)];
  const customers = [customer(1, -38.1), customer(2, -38.101), customer(3, -38.102), customer(4, -38.103), customer(5, -38.104)];
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: {
    assets, customers, sites: [], fibers: [], links: [], ctos: [], backbone: [], equipment_templates: [], cable_templates: [],
    ports: [41,42,43,44,45].map((id, i) => ({ id, asset_id: i + 101, label: 'IN', kind: 'optical', direction: 'in' })),
    services: [1,2,3,4,5].map((id) => ({ id, active: id !== 5, customer_id: id, ont_port_id: id + 40, code: `S-${id}` })),
    cables: [{ id: 20, name: 'Ramal', code: 'RAMAL-GEO', geometry: { type: 'LineString', coordinates: [[-38.1,-4.5],[-38.102,-4.5]] } }],
  } }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.send(JSON.stringify({
    type: 'snapshot', generated_at: 1767268800,
    sites: [], olts: [{ id: 1, code: 'OLT-TESTE', site_id: null, state: 'online' }],
    ports: [{ id: 101, olt_id: 1, label: 'PON 1', state: 'online' }], onus: [], ctos: [], alarms: [], backbone: [],
    asset_states: {}, asset_sites: {}, scope_assets: {}, scope_cables: { 20: [101] },
    radius: 'ok', zabbix: { last_success: null, state: 'unavailable' },
    sessions: [{ customer_id: 1, pon_id: 101, state: 'offline' }, { customer_id: 3, pon_id: 101, state: 'online' }],
    localization: { mode: 'demo', quality: 'ok', unmapped_service_count: 0, results: [
      { olt_id: 1, pon_id: 101, outcome: 'candidate', confidence: 'low', affected_onu_ids: [101, 102],
        affected_cto_ids: [11], comparison_onu_count: 2, comparison_onu_ids: [103, 104], comparison_cto_ids: [11, 12],
        onu_cto_pairs: [[101,11],[102,11],[103,11],[104,12]], candidates: [{ cable_id: 20, scope: 'fiber', fiber_ids: [42] }],
        evidence: [{ source: 'RADIUS', kind: 'confirmed_stops_in_window', count: 2 }] },
    ] },
  })));
  await page.goto('/');
  const clients = page.getByRole('switch', { name: /Clientes/ });
  await expect(clients).not.toBeChecked();
  const clientMarkers = () => page.evaluate(async () => {
    const map = (window as any).__soulMap;
    const data = await map.getSource('noc-nodes').getData();
    return data.features.filter((f: any) => f.properties.kind === 'customer')
      .map((f: any) => f.properties.operational_status ?? null);
  });
  await expect.poll(clientMarkers).toEqual([]);
  // Manual inventory access remains possible, but no individual PPPoE status
  // is passed to map features.
  await clients.check();
  await expect.poll(clientMarkers).toEqual([null, null, null, null, null]);
  await page.getByRole('button', { name: 'Painel NOC' }).click();
  const location = page.getByRole('region', { name: 'Localização de falhas' });
  await expect(location).toContainText('CTOs com ONUs afetadas: CTO-11');
  await expect(location).toContainText('2 cliente(s) vinculado(s) às ONUs afetadas · 2 vinculado(s) às ONUs online');
  await location.getByText('Comparação por CTO', { exact: true }).click();
  await expect(location.getByText(/CTO-11: 2 afetados \/ 1 comparação/)).toBeVisible();
  await expect(location.getByText(/CTO-12: 0 afetados \/ 1 comparação/)).toBeVisible();
  if (process.env.SOUL_GEO_PANEL_SCREENSHOT) await page.screenshot({ path: process.env.SOUL_GEO_PANEL_SCREENSHOT });
  // Live dashboard already marks the affected CTO without a user click.
  await expect.poll(() => page.evaluate(async () => {
    const data = await (window as any).__soulMap.getSource('noc-suspects').getData();
    return data.features.map((f: any) => [f.geometry.type, f.properties.geo_kind ?? 'cable', f.properties.geo_status ?? f.properties.cable]);
  })).toEqual([['LineString','cable','RAMAL-GEO'], ['Point','cto','mixed']]);
  await location.getByRole('button', { name: 'Ver trechos no mapa' }).click();
  await expect(clients).not.toBeChecked();
  await expect.poll(clientMarkers).toEqual([]);
  await expect.poll(() => page.evaluate(async () => {
    const data = await (window as any).__soulMap.getSource('noc-suspects').getData();
    return data.features.map((f: any) => [f.geometry.type, f.properties.geo_kind ?? 'cable', f.properties.geo_status ?? f.properties.cable]);
  })).toEqual([['LineString','cable','RAMAL-GEO'], ['Point','cto','mixed']]);
  await expect(page.getByText('● CTO com ambos')).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const map = (window as any).__soulMap;
    return !map.isMoving() && Math.abs(map.getCenter().lng + 38.1015) < .01 && map.getZoom() > 14;
  })).toBe(true);
  if (process.env.SOUL_GEO_MAP_SCREENSHOT) await page.screenshot({ path: process.env.SOUL_GEO_MAP_SCREENSHOT });
});

test('alarme integral da PON mostra CTOs potenciais sem cabo suspeito ou clientes no mapa', async ({ page }) => {
  const box = (id: number, x: number) => ({ id, name: 'CTO teste', code: `CTO-${id}`, kind: 'cto',
    geometry: { type: 'Point', coordinates: [x, -4.5] } });
  const impact = { active: true, kind: 'pon_down', at: 1767268800, radius_available: false,
    total: 12, offline: 0, online: 0, unknown: 12,
    ctos: [11,12].map(id => ({ id, status: 'potential', offline: 0, online: 0, unknown: 6, located: 0, max_distance_m: null })) };
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: {
    sites: [], assets: [box(11,-38.1),box(12,-38.102)], ports: [], fibers: [], links: [], services: [],
    customers: [], ctos: [], cables: [], backbone: [], equipment_templates: [], cable_templates: [],
  } }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.send(JSON.stringify({
    type: 'snapshot', generated_at: 1767268800, sites: [],
    olts: [{ id: 1, code: 'OLT-TESTE', site_id: null, state: 'online' }],
    ports: [{ id: 101, olt_id: 1, label: 'PON 1', state: 'offline' }],
    onus: [], ctos: [], alarms: [], backbone: [], asset_states: {}, asset_sites: {}, scope_assets: {},
    scope_cables: {}, sessions: [], radius: 'unavailable', zabbix: { last_success: 1767268800, state: 'fresh' },
    localization: { mode: 'live', quality: 'unavailable', unmapped_service_count: 0, results: [
      { olt_id: 1, pon_id: 101, outcome: 'upstream_or_power', confidence: 'none', candidates: [],
        affected_onu_ids: [], affected_cto_ids: [11,12], evidence: [], impact },
    ] },
  })));
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC' }).click();
  const location = page.getByRole('region', { name: 'Localização de falhas' });
  await expect(location).toContainText('PON indisponível · OLT-TESTE / PON 1');
  await expect(location).toContainText('RADIUS indisponível · 12 clientes vinculados · offline não confirmado');
  await expect(location).toContainText('Causa não confirmada.');
  await location.getByRole('button', { name: 'Ver CTOs afetadas' }).click();
  await expect.poll(() => page.evaluate(async () => {
    const data = await (window as any).__soulMap.getSource('noc-suspects').getData();
    return data.features.map((f: any) => [f.properties.cto_id, f.properties.geo_status]);
  })).toEqual([[11,'potential'],[12,'potential']]);
  await expect(page.getByText('● CTO possivelmente afetada')).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const map = (window as any).__soulMap;
    return !map.isMoving() && Math.abs(map.getCenter().lng + 38.101) < .01 && map.getZoom() > 14;
  })).toBe(true);
  if (process.env.SOUL_IMPACT_SCREENSHOT) await page.screenshot({path: process.env.SOUL_IMPACT_SCREENSHOT});
});
