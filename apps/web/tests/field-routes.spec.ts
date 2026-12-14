import { expect, test } from '@playwright/test';
import { parseSatelliteSettings } from '../src/basemap';
import { googleMapsDirections } from '../src/FieldRoutes';

test('só aceita tiles XYZ explícitos HTTPS ou locais, com atribuição e sem credenciais', () => {
  expect(parseSatelliteSettings({ url: '/tiles/{z}/{x}/{y}.png', attribution: '© Projeto fictício' }))
    .toEqual({ url: '/tiles/{z}/{x}/{y}.png', attribution: '© Projeto fictício', tileSize: 256, maxzoom: 19 });
  expect(parseSatelliteSettings({ url: 'https://tiles.example.test/{z}/{x}/{y}.png', attribution: '© Exemplo', size: '512', maxZoom: '18' })?.maxzoom).toBe(18);
  for (const url of [
    'http://tiles.example.test/{z}/{x}/{y}.png', '//tiles.example.test/{z}/{x}/{y}.png',
    'https://usuario:token@tiles.example.test/{z}/{x}/{y}.png', '/tiles/{z}/{x}/{y}.png?token=oculto',
    '/tiles/{z}/{x}/{y}.png#chave', 'file:///tiles/{z}/{x}/{y}.png', '/tiles/{z}/{x}/literal.png',
    'https://{z}.example.test/{x}/{y}.png',
  ]) expect(parseSatelliteSettings({ url, attribution: 'Exemplo' })).toBeNull();
  expect(parseSatelliteSettings({ url: '/tiles/{z}/{x}/{y}.png' })).toBeNull();
  expect(parseSatelliteSettings({ url: '/tiles/{z}/{x}/{y}.png', attribution: 'Exemplo', size: '-1' })).toBeNull();
});

test('URL de direções transmite apenas coordenadas do ponto explicitamente escolhido', () => {
  const url = new URL(googleMapsDirections([-38.1234567, -4.51])!);
  expect(url.origin).toBe('https://www.google.com');
  expect(url.pathname).toBe('/maps/dir/');
  expect(Object.fromEntries(url.searchParams)).toEqual({ api: '1', destination: '-4.510000,-38.123457', travelmode: 'driving' });
  expect(googleMapsDirections([181, 0])).toBeNull();
  expect(googleMapsDirections([0, 0])).toBeNull();
});

test('abre rota de campo para uma ponta do cabo sem expor assinantes nem consultar Google previamente', async ({ page, context }) => {
  const calls: string[] = [];
  await context.route('https://www.google.com/maps/dir/**', async route => {
    calls.push(route.request().url());
    expect(route.request().headers().referer).toBeUndefined();
    await route.fulfill({ contentType: 'text/plain', body: 'Maps simulado' });
  });
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: {
    sites: [{ id: 7, code: 'POP-FICTÍCIO', name: 'POP piloto', geometry: { type: 'Point', coordinates: [-38.2, -4.5] } }],
    assets: [],
    ports: [], links: [], services: [], fibers: [], ctos: [], backbone: [], equipment_templates: [], cable_templates: [],
    customers: [{ id: 99, code: 'CLIENTE-FICTÍCIO-PRIVADO', name: 'Cliente fictício', geometry: { type: 'Point', coordinates: [-38.35, -4.68] } }],
    cables: [{ id: 5, code: 'CABO-PILOTO', name: 'Cabo fictício', notes: 'Nota de campo',
      geometry: { type: 'LineString', coordinates: [[-38.2, -4.5], [-38.19, -4.51]] }, pole_ids: [], route_m: 1500, reserve_m: 0 }],
  } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Engenharia', exact: true }).click();
  await page.getByRole('button', { name: 'Rotas de campo', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Rotas de campo' });
  await expect(panel.getByLabel('Tipo de destino').locator('option')).toHaveText(['POP', 'CTO', 'Caixa de emenda', 'Cabo']);
  await panel.getByLabel('Tipo de destino').selectOption('cable');
  await panel.getByLabel('Buscar destino por código ou nome').fill('piloto');
  await panel.getByLabel('Destino da equipe').selectOption('5');
  const link = panel.getByRole('link', { name: 'Abrir rota no Google Maps' });
  await expect(link).toHaveCount(0);
  await panel.getByLabel('Ponta de acesso').selectOption('Z');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(panel.getByText('Latitude -4.510000 · Longitude -38.190000')).toBeVisible();
  expect(calls).toEqual([]);
  const opened = context.waitForEvent('page');
  await link.click();
  const directions = await opened;
  await expect(directions.getByText('Maps simulado')).toBeVisible();
  expect(calls).toEqual([googleMapsDirections([-38.19, -4.51])]);
  await expect(panel.getByText('CLIENTE-FICTÍCIO-PRIVADO')).toHaveCount(0);
});

test('Satélite fica indisponível sem configuração explícita', async ({ page }) => {
  test.skip(Boolean(process.env.SOUL_TEST_SATELLITE), 'Exige fonte ausente.');
  await page.goto('/');
  await page.getByRole('button', { name: /^Base/ }).click();
  await expect(page.getByRole('option', { name: /Satélite \(indisponível\)/ })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('data-base', 'schematic');
});

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGUlEQVR4nGOUTAlgIAUwkaR6VMOohiGlAQCmLQDtx/17HgAAAABJRU5ErkJggg==', 'base64');

test('carrega fonte raster autorizada com crédito e preserva camadas ao trocar a base', async ({ page }) => {
  test.skip(!process.env.SOUL_TEST_SATELLITE, 'Use SOUL_TEST_SATELLITE=1 para a fonte sintética.');
  let tiles = 0;
  await page.route('**/satellite-test/**/*.png', route => {
    tiles++;
    return route.fulfill({ contentType: 'image/png', body: pixel });
  });
  await page.goto('/');
  const canvas = page.getByTestId('map-canvas');
  await expect(canvas).toHaveAttribute('aria-busy', 'false');
  const network = () => page.evaluate(() => (window as any).__soulMap.getStyle().layers.map((layer: any) => layer.id)
    .filter((name: string) => name.startsWith('noc-')));
  await expect.poll(async () => (await network()).length).toBeGreaterThan(0);
  const before = await network();
  expect(tiles).toBe(0);
  await page.getByRole('button', { name: /^Base/ }).click();
  await page.getByRole('option', { name: /^Satélite/ }).click();
  await expect(canvas).toHaveAttribute('data-base', 'satellite');
  await expect(page.locator('.base-indicator')).toHaveText('Satélite');
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('© Imagens sintéticas & licenciadas');
  expect(tiles).toBeGreaterThan(0);
  expect(await network()).toEqual(before);
});

test('volta para a base esquemática se a fonte raster falhar', async ({ page }) => {
  test.skip(!process.env.SOUL_TEST_SATELLITE, 'Use SOUL_TEST_SATELLITE=1 para a fonte sintética.');
  let tiles = 0;
  await page.route('**/satellite-test/**/*.png', route => { tiles++; return route.abort(); });
  await page.goto('/');
  await page.getByRole('button', { name: /^Base/ }).click();
  await page.getByRole('option', { name: /^Satélite/ }).click();
  await expect.poll(() => tiles).toBeGreaterThan(0);
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('data-base', 'schematic', { timeout: 12_000 });
  await expect(page.locator('.base-indicator')).toHaveText('Base esquemática local');
});
