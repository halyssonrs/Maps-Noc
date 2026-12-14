import { expect, test, type Page } from '@playwright/test';
import { BASE_STYLES } from '../src/basemap';
import { routeLength } from '../src/geography';

async function openMap(page: Page) {
  await page.goto('/');
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Mapa da rede', exact: true })).toBeVisible();
  return map.locator('canvas');
}

interface MapSnapshot {
  zoom: number;
  center: [number, number];
  layers: string[];
  nodeCount: number;
  linkCount: number;
  nodeKinds: Record<string, number>;
  linkKinds: Record<string, number>;
  pathCount: number;
}

async function snapshotMap(page: Page): Promise<MapSnapshot> {
  return page.evaluate(async () => {
    const map = (window as any).__soulMap;
    if (!map) throw new Error('Mapa de depuração indisponível');
    const data = async (id: string) => (await map.getSource(id)?.getData()) ?? { features: [] };
    const [nodes, links, paths] = await Promise.all([data('noc-nodes'), data('noc-links'), data('noc-paths')]);
    const countByKind = (features: any[]) => features.reduce<Record<string, number>>((acc, feature) => {
      const kind = feature.properties?.kind;
      acc[kind] = (acc[kind] ?? 0) + 1;
      return acc;
    }, {});
    const center = map.getCenter();
    return {
      zoom: map.getZoom(),
      center: [center.lng, center.lat],
      layers: map.getStyle().layers.map((layer: any) => layer.id),
      nodeCount: nodes.features.length,
      linkCount: links.features.length,
      nodeKinds: countByKind(nodes.features),
      linkKinds: countByKind(links.features),
      pathCount: paths.features.filter((feature: any) => feature.geometry?.type === 'LineString').length,
    };
  });
}

test('navega, controla as camadas, expande grupos e localiza um endereço', async ({ page }) => {
  const canvas = await openMap(page);
  await expect(page.locator('.base-indicator')).toHaveText(process.env.SOUL_TEST_ONLINE ? 'OpenFreeMap' : 'Base esquemática local');
  const zoom = page.getByLabel('Nível de zoom');
  await expect(zoom).toHaveText(/13\.[56]/);
  await page.getByRole('button', { name: 'Aproximar' }).click();
  await expect(zoom).toHaveText(/14\.[56]/);
  await page.getByRole('button', { name: 'Afastar' }).click();
  await expect(zoom).toHaveText(/13\.[56]/);

  const fiber = page.getByRole('switch', { name: 'Cabos ópticos' });
  await fiber.uncheck();
  await expect(page.getByText('4 de 5 visíveis')).toBeVisible();
  await fiber.check();
  const groups = page.getByRole('switch', { name: 'Agrupar marcadores' });
  await groups.uncheck();
  await expect(groups).not.toBeChecked();
  await groups.check();

  await page.getByRole('button', { name: 'Afastar' }).click();
  await page.getByRole('button', { name: 'Afastar' }).click();
  await expect(zoom).toHaveText(/11\.[56]/);
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
  const bounds = (await canvas.boundingBox())!;
  // At zoom 11.55 the eastern demo branch forms a cluster offset from the initial center.
  const clusterPosition = { x: Math.round(bounds.width / 2 + 27), y: Math.round(bounds.height / 2 + 10) };
  await expect.poll(async () => {
    await page.mouse.move(bounds.x + clusterPosition.x + 2, bounds.y + clusterPosition.y);
    await page.mouse.move(bounds.x + clusterPosition.x, bounds.y + clusterPosition.y);
    return canvas.evaluate((element) => element.style.cursor);
  }).toBe('pointer');
  await canvas.click({ position: clusterPosition });
  await expect(page.getByRole('status')).toContainText('Grupo de marcadores expandido.');

  const search = page.getByRole('searchbox').or(page.getByRole('textbox', { name: 'Buscar endereço ou ativo' }));
  await search.fill('conexoes 28');
  await page.getByRole('button', { name: /Rua das Conexões, 28/ }).click();
  const details = page.getByRole('region', { name: 'Detalhes do elemento' });
  await expect(details.getByRole('heading')).toHaveText('Rua das Conexões, 28');
  await expect(zoom).toHaveText('Zoom 16.8');
  await page.getByRole('button', { name: 'Voltar à área da rede' }).click();
  await expect(zoom).toHaveText(/13\.[56]/);
});

test('desenha, desfaz, mede e remove traçados', async ({ page }) => {
  const canvas = await openMap(page);
  const { width, height } = (await canvas.boundingBox())!;
  const first = { x: width * 0.32, y: height * 0.53 };
  const second = { x: width * 0.57, y: height * 0.62 };

  await page.getByRole('button', { name: 'Desenhar rota' }).click();
  const confirm = page.getByRole('button', { name: 'Concluir' });
  await expect(confirm).toBeDisabled();
  await canvas.click({ position: first });
  await canvas.click({ position: second });
  await expect(confirm).toBeEnabled();
  await page.getByRole('button', { name: 'Desfazer último ponto' }).click();
  await expect(confirm).toBeDisabled();
  await canvas.click({ position: second });
  await confirm.click();
  await expect(page.getByRole('heading', { name: 'Rota desenhada' })).toBeVisible();

  await page.getByRole('button', { name: 'Medir distância' }).click();
  await canvas.click({ position: first });
  await canvas.click({ position: second });
  await expect(page.getByLabel('Distância acumulada')).toHaveText(/^[1-9].* (m|km)$/);
  await confirm.click();
  await expect(page.getByRole('heading', { name: 'Distância medida' })).toBeVisible();
  await page.getByRole('button', { name: 'Apagar último traçado' }).click();
  await expect(page.getByRole('heading', { name: 'Rota desenhada' })).toBeVisible();
});

test('alterna as cinco bases preservando equipamentos, cabos e traçados', async ({ page }) => {
  const colors: Record<string, string> = {
    liberty: '#123456', bright: '#234567', positron: '#345678', dark: '#456789', fiord: '#567890',
  };
  await page.route(/https:\/\/tiles\.openfreemap\.org\/styles\/(liberty|bright|positron|dark|fiord)$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    route.fulfill({ json: {
      version: 8,
      name: `Base de teste ${id}`,
      sources: {},
      layers: [{ id: 'background', type: 'background', paint: { 'background-color': colors[id] } }],
    } });
  });

  const canvas = await openMap(page);

  await page.getByRole('button', { name: 'Desenhar rota' }).click();
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width * 0.34, y: box.height * 0.54 } });
  await canvas.click({ position: { x: box.width * 0.6, y: box.height * 0.6 } });
  await page.getByRole('button', { name: 'Concluir' }).click();
  await expect(page.getByRole('heading', { name: 'Rota desenhada' })).toBeVisible();

  const before = await snapshotMap(page);
  expect(before.nodeCount).toBeGreaterThan(0);
  expect(before.linkCount).toBeGreaterThan(0);
  expect(before.pathCount).toBe(1);
  expect(before.nodeKinds.pop).toBeGreaterThan(0);
  expect(before.nodeKinds.splitter).toBeGreaterThan(0);
  expect(before.nodeKinds.ont).toBeGreaterThan(0);
  expect(before.linkKinds.fiber).toBeGreaterThan(0);
  expect(before.linkKinds.backbone).toBeGreaterThan(0);
  const nocLayers = before.layers.filter((id) => id.startsWith('noc-'));

  for (const style of BASE_STYLES) {
    await page.getByRole('button', { name: /^Base/ }).click();
    await page.getByRole('option', { name: new RegExp(style.label) }).click();
    await page.waitForFunction(({ color }) => {
      const map = (window as any).__soulMap;
      const style = map?.getStyle();
      if (!map || !style) return false;
      const background = style.layers?.find((layer: any) => layer.id === 'background')?.paint?.['background-color'];
      return background === color && style.layers?.some((layer: any) => layer.id === 'noc-link-aura');
    }, { color: colors[style.id] }, { timeout: 15_000 });

    const after = await snapshotMap(page);
    expect(after.layers.filter((id) => id.startsWith('noc-'))).toEqual(nocLayers);
    expect(after.nodeCount).toBe(before.nodeCount);
    expect(after.linkCount).toBe(before.linkCount);
    expect(after.nodeKinds).toEqual(before.nodeKinds);
    expect(after.linkKinds).toEqual(before.linkKinds);
    expect(after.pathCount).toBe(before.pathCount);
    expect(after.zoom).toBeCloseTo(before.zoom, 2);
    expect(after.center[0]).toBeCloseTo(before.center[0], 5);
    expect(after.center[1]).toBeCloseTo(before.center[1], 5);
    await expect(page.locator('.base-switcher-value')).toHaveText(style.label);
  }
});

test('mantém a base atual quando a base escolhida falha', async ({ page }) => {
  await page.route('**/styles/fiord', (route) => route.abort());
  await openMap(page);
  const initialLabel = (await page.locator('.base-switcher-value').textContent())?.trim();
  const initialBase = await page.locator('[data-testid="map-canvas"]').getAttribute('data-base');

  await page.getByRole('button', { name: /^Base/ }).click();
  await page.getByRole('option', { name: /Fiord/ }).click();

  await expect(page.locator('.base-switcher-value')).toHaveText(initialLabel ?? '');
  await expect(page.locator('[data-testid="map-canvas"]')).toHaveAttribute('data-base', initialBase ?? 'schematic');
  await expect(page.getByRole('alert')).toContainText('Não foi possível carregar a base Fiord');
});

test('mantém a base online quando uma base falha', async ({ page }) => {
  test.skip(!process.env.SOUL_TEST_ONLINE, 'Requer acesso externo ao OpenFreeMap.');
  await openMap(page);
  await expect(page.locator('.base-indicator')).toHaveText('OpenFreeMap', { timeout: 25_000 });

  await page.getByRole('button', { name: /^Base/ }).click();
  await page.getByRole('option', { name: /Liberty/ }).click();
  await expect(page.locator('.base-switcher-value')).toHaveText('Liberty');
  await expect(page.locator('.base-indicator')).toHaveText('OpenFreeMap', { timeout: 25_000 });

  await page.route('**/styles/fiord', (route) => route.abort());
  await page.getByRole('button', { name: /^Base/ }).click();
  await page.getByRole('option', { name: /Fiord/ }).click();

  await expect(page.locator('.base-switcher-value')).toHaveText('Liberty');
  await expect(page.locator('[data-testid="map-canvas"]')).toHaveAttribute('data-base', 'liberty');
  await expect(page.locator('.base-indicator')).toHaveText('OpenFreeMap');
  await expect(page.getByRole('alert')).toContainText('Não foi possível carregar a base Fiord');
});

test('navega pelo seletor de bases com teclado', async ({ page }) => {
  await page.route(/https:\/\/tiles\.openfreemap\.org\/styles\/(liberty|bright|positron|dark|fiord)$/, (route) => {
    route.fulfill({ json: {
      version: 8,
      sources: {},
      layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#101010' } }],
    } });
  });
  await openMap(page);
  const initialLabel = (await page.locator('.base-switcher-value').textContent())?.trim();
  const startIndex = initialLabel === 'Esquemática'
    ? 0
    : BASE_STYLES.findIndex((style) => style.label === initialLabel);
  const option = (index: number) => page.getByRole('option', { name: new RegExp(BASE_STYLES[index].label) });
  const trigger = page.getByRole('button', { name: /^Base/ });

  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  await expect(option(startIndex)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(option((startIndex + 1) % BASE_STYLES.length)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('option', { name: /Bright/ })).toHaveCount(0);

  await page.keyboard.press('Enter');
  await page.keyboard.press('Home');
  await expect(option(0)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(option(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.base-switcher-value')).toHaveText('Bright');
  await expect(page.locator('[data-testid="map-canvas"]')).toHaveAttribute('data-base', 'bright');
});

test('carrega as cinco bases reais preservando a camada de rede', async ({ page }) => {
  test.skip(!process.env.SOUL_TEST_ONLINE, 'Requer acesso externo ao OpenFreeMap.');
  await openMap(page);
  await expect(page.locator('.base-indicator')).toHaveText('OpenFreeMap', { timeout: 25_000 });
  const before = await snapshotMap(page);
  expect(before.nodeCount).toBeGreaterThan(0);
  expect(before.linkCount).toBeGreaterThan(0);

  for (const style of BASE_STYLES) {
    await page.getByRole('button', { name: /^Base/ }).click();
    await page.getByRole('option', { name: new RegExp(style.label) }).click();
    await expect(page.locator('.base-switcher-value')).toHaveText(style.label);
    await expect(page.locator('.base-indicator')).toHaveText('OpenFreeMap', { timeout: 25_000 });
    const after = await snapshotMap(page);
    expect(after.nodeCount).toBe(before.nodeCount);
    expect(after.linkCount).toBe(before.linkCount);
    expect(after.layers.filter((id) => id.startsWith('noc-'))).toEqual(before.layers.filter((id) => id.startsWith('noc-')));
  }
});

test('calcula geodesia em metros, inclusive ao cruzar o antimeridiano', () => {
  expect(routeLength([[0, 0], [0, 1]])).toBeCloseTo(111195.08, 2);
  expect(routeLength([[179.5, 0], [-179.5, 0]])).toBeCloseTo(111195.08, 2);
});

test('consulta o geocodificador configurado sob solicitação explícita', async ({ page }) => {
  let queries = 0;
  await page.route('**/geocoder/api/**', async (route) => {
    queries++;
    expect(new URL(route.request().url()).searchParams.get('q')).toBe('Rua da Estação');
    await route.fulfill({ json: { features: [{
      type: 'Feature', geometry: { type: 'Point', coordinates: [-46.617, -23.546] },
      properties: { name: 'Rua da Estação', housenumber: '15', city: 'São Paulo' },
    }] } });
  });
  await openMap(page);
  await page.getByRole('textbox', { name: 'Buscar endereço ou ativo' }).fill('Rua da Estação');
  const button = page.getByRole('button', { name: 'Consultar geocodificador' });
  await expect(button).toBeVisible();
  expect(queries).toBe(0);
  await button.click();
  await page.getByRole('button', { name: /Rua da Estação, 15/ }).click();
  await expect(page.getByRole('region', { name: 'Detalhes do elemento' })).toContainText('Rua da Estação, 15');
  expect(queries).toBe(1);
});

test('importa GeoJSON e KML e rejeita dados inválidos', async ({ page }) => {
  await openMap(page);
  const files = page.getByLabel('GeoJSON ou KML');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Importar arquivo' }).click();
  await (await chooser).setFiles({
    name: 'área.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify({
      type: 'Feature', properties: { name: 'Área fictícia' },
      geometry: { type: 'Polygon', coordinates: [[[ -46.61, -23.55 ], [ -46.60, -23.55 ], [ -46.60, -23.54 ], [ -46.61, -23.55 ]]] },
    })),
  });
  await expect(page.getByRole('status')).toContainText('área.geojson · 1 feição importada');
  await expect(page.getByRole('checkbox', { name: /área.geojson/ })).toBeChecked();
  await page.getByRole('checkbox', { name: /área.geojson/ }).uncheck();

  await files.setInputFiles({
    name: 'ramal.kml', mimeType: 'application/vnd.google-earth.kml+xml',
    buffer: Buffer.from('<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>Ramal</name><LineString><coordinates>-46.61,-23.55 -46.60,-23.54</coordinates></LineString></Placemark></kml>'),
  });
  await expect(page.getByRole('status')).toContainText('ramal.kml · 1 feição importada');
  await page.getByRole('button', { name: 'Remover ramal.kml' }).click();
  await expect(page.getByText('ramal.kml', { exact: true })).toHaveCount(0);

  await files.setInputFiles({
    name: 'inválido.geojson', mimeType: 'application/geo+json',
    buffer: Buffer.from('{"type":"Point","coordinates":[-460,23]}'),
  });
  await expect(page.getByRole('alert')).toContainText('geometria inválida');
});

test('mantém as ferramentas acessíveis em tela móvel', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openMap(page);
  const layers = page.getByRole('button', { name: 'Mostrar camadas' });
  await expect(layers).toBeVisible();
  await expect(page.getByRole('switch', { name: 'POPs e OLTs' })).not.toBeVisible();
  await layers.click();
  await expect(page.getByRole('switch', { name: 'POPs e OLTs' })).toBeVisible();
  await page.getByRole('button', { name: 'Fechar camadas', exact: true }).click();
  await expect(layers).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Medir distância' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sandbox óptico' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Engenharia", exact: true })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(page.locator('.base-indicator')).toHaveText(process.env.SOUL_TEST_ONLINE ? 'OpenFreeMap' : 'Base esquemática local');
  await page.screenshot({ path: testInfo.outputPath('mapa-mobile.png') });
});

test('reserva espaço para os menus sem cobrir a localização nem o mapa', async ({ page }) => {
  await openMap(page);
  const canvas = page.getByTestId('map-canvas');
  const baseMenu = page.getByRole('listbox', { name: 'Base cartográfica' });
  const locality = page.getByText(/São Paulo, SP/);
  const toolbar = page.getByRole('region', { name: 'Cadastro de infraestrutura externa no mapa' });
  const baseTrigger = page.getByRole('button', { name: /^Base/ });

  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const inventory = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  const desktopCanvas = (await canvas.boundingBox())!;
  expect(desktopCanvas.x + desktopCanvas.width).toBeLessThanOrEqual((await inventory.boundingBox())!.x);
  await inventory.getByRole('button', { name: 'Fechar inventário' }).click();

  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByRole('button', {name: 'Engenharia', exact: true})).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', {name: 'Painel NOC', exact: true})).toBeInViewport({ ratio: 1 });
    const mapTools = page.getByRole('button', { name: 'Aproximar' });
    await expect(locality).toBeInViewport();
    const localityBox = (await locality.boundingBox())!;
    const toolsBox = (await mapTools.boundingBox())!;
    expect(localityBox.x + localityBox.width <= toolsBox.x || localityBox.y + localityBox.height <= toolsBox.y).toBe(true);

    await baseTrigger.click();
    await expect(baseMenu).toBeVisible();
    const baseBox = (await baseMenu.boundingBox())!;
    const toolbarBox = (await toolbar.boundingBox())!;
    const canvasBox = (await canvas.boundingBox())!;
    expect(baseBox.y + baseBox.height).toBeLessThanOrEqual(canvasBox.y);
    expect(toolbarBox.y + toolbarBox.height).toBeLessThanOrEqual(canvasBox.y);
    await expect(locality).toBeInViewport();
    await page.keyboard.press('Escape');
  }

  await page.getByRole('button', { name: 'Mostrar camadas' }).click();
  const layers = (await page.getByRole('complementary', { name: 'Camadas e importação' }).boundingBox())!;
  expect(layers.y + layers.height).toBeLessThanOrEqual((await locality.boundingBox())!.y);
  await expect(canvas).toBeInViewport();
});

test('carrega a base licenciada e exibe sua atribuição', async ({ page }, testInfo) => {
  test.skip(!process.env.SOUL_TEST_ONLINE, 'Requer acesso externo ao OpenFreeMap.');
  await openMap(page);
  await expect(page.locator('.base-indicator')).toHaveText('OpenFreeMap', { timeout: 25_000 });
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenStreetMap');
  await page.screenshot({ path: testInfo.outputPath('mapa-desktop.png') });
});

test('mantém a camada de rede quando a cartografia externa falha', async ({ page }) => {
  test.skip(!process.env.SOUL_TEST_ONLINE, 'Exercita o caminho de fallback da base externa.');
  await page.route('https://tiles.openfreemap.org/styles/dark', (route) => route.abort());
  await openMap(page);
  await expect(page.locator('.base-indicator')).toHaveText('Base esquemática local');
  await page.getByRole('textbox', { name: 'Buscar endereço ou ativo' }).fill('POP-DEMO');
  await page.getByRole('button', { name: /^POP-DEMO/ }).click();
  await expect(page.getByRole('region', { name: 'Detalhes do elemento' })).toContainText('Huawei');
});
