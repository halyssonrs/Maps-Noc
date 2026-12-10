import { expect, test, type Page } from '@playwright/test';

const api = '/api/v1/inventory';
const origin = [-46.708, -23.545], end = [-46.700, -23.545], center = [-46.704, -23.545];

async function clickOnMap(page: Page, coordinates: number[]) {
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  const position = await page.evaluate(coordinates => {
    const p = (window as any).__soulMap.project(coordinates);
    return { x: p.x, y: p.y };
  }, coordinates);
  await map.locator('canvas').click({ position });
}

test('vincula duas CTOs pelo mapa e edita o traçado sem refazer o cabo', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  const tag = Date.now();
  async function add(path: string, body: object) {
    const response = await page.request.post(`${api}/${path}`, { data: body });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()).id as number;
  }
  const poleA = await add('assets', { kind: 'pole', code: `POSTE-A-${tag}`, name: 'Poste A', point: origin });
  const poleZ = await add('assets', { kind: 'pole', code: `POSTE-Z-${tag}`, name: 'Poste Z', point: end });
  const ctoA = await add('assets', { kind: 'cto', code: `CTO-A-${tag}`, name: 'Caixa A', point: origin, mount_id: poleA, cto_capacity: 4 });
  const ctoZ = await add('assets', { kind: 'cto', code: `CTO-Z-${tag}`, name: 'Caixa Z', point: end, mount_id: poleZ, cto_capacity: 4 });
  const code = `CABO-CTO-${tag}`;
  const id = await add('cables', { code, name: 'Cabo de teste', line: [origin, end], strand_count: 4 });
  async function snapshot() {
    const snapshot = await (await page.request.get(api)).json();
    return { cable: snapshot.cables.find((cable: { id: number }) => cable.id === id),
      fibers: snapshot.fibers.filter((fiber: { cable_id: number }) => fiber.cable_id === id).map((fiber: { id: number }) => fiber.id),
      countLinks: snapshot.links.length };
  }
  const original = await snapshot();
  await page.goto('/');
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 16 }), center);
  await expect.poll(() => page.evaluate(({ point, code }) => {
    const map = (window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(point)).some((feature: any) => feature.properties.name === code);
  }, { point: center, code })).toBe(true);
  await clickOnMap(page, center);
  const dialog = page.getByRole('dialog', { name: `Diagrama do cabo · ${code}` });
  await dialog.getByRole('button', { name: 'Vincular pontas' }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await panel.getByRole('button', { name: 'Escolher CTO ou caixa no mapa para a origem' }).click();
  await clickOnMap(page, origin);
  await expect(panel.getByRole('combobox', { name: 'Origem do cabo' })).toHaveValue(`asset:${ctoA}`);
  await panel.getByRole('button', { name: 'Escolher CTO ou caixa no mapa para o destino' }).click();
  await clickOnMap(page, end);
  await expect(panel.getByRole('combobox', { name: 'Destino do cabo' })).toHaveValue(`asset:${ctoZ}`);
  await panel.getByRole('button', { name: 'Salvar vínculos' }).click();
  await expect(panel.getByText('Cadastro salvo.', { exact: true })).toBeVisible();
  await expect.poll(async () => (await snapshot()).cable.destination_asset_id).toBe(ctoZ);
  expect((await snapshot()).cable.geometry.coordinates).toEqual([origin, end]);

  await panel.getByLabel('Filtrar cadastros').fill(code);
  await panel.getByRole('button', { name: `Abrir diagrama · ${code}` }).click();
  await dialog.getByRole('button', { name: 'Editar cabo', exact: true }).click();
  await panel.getByRole('textbox', { name: 'Nome do cabo' }).fill('Cabo revisado');
  await panel.getByRole('button', { name: 'Editar traçado no mapa' }).click();
  const tools = page.getByRole('region', { name: 'Traçado do cabo' });
  await expect(tools).toContainText('2 vértices');
  await tools.getByRole('button', { name: 'Inserir vértice' }).click();
  await clickOnMap(page, center);
  await expect(tools).toContainText('3 vértices');
  await tools.getByRole('button', { name: 'Remover vértice' }).click();
  await expect(tools).toContainText('2 vértices');
  await tools.getByRole('button', { name: 'Desfazer vértice' }).click();
  await expect(tools).toContainText('3 vértices');

  // Drive the actual drag on the map, not an API replacement of the geometry.
  const pixels = await page.evaluate(async () => {
    const map = (window as any).__soulMap;
    const data = await map.getSource('noc-paths').getData();
    const vertex = data.features.find((feature: any) => feature.properties.cable_vertex === 1);
    const from = map.project(vertex.geometry.coordinates);
    const host = map.getCanvas().getBoundingClientRect();
    return { x: host.x + from.x, y: host.y + from.y };
  });
  await page.mouse.move(pixels.x, pixels.y);
  await page.mouse.down();
  await page.mouse.move(pixels.x, pixels.y + 33, { steps: 8 });
  await page.mouse.up();
  await expect(tools.getByRole('combobox', { name: 'Vértice do traçado' })).toHaveValue('1');
  if (process.env.SOUL_CABLE_EDIT_SCREENSHOT) await page.screenshot({ path: process.env.SOUL_CABLE_EDIT_SCREENSHOT });
  await tools.getByRole('button', { name: 'Aplicar traçado' }).click();
  expect((await snapshot()).cable.geometry.coordinates).toEqual([origin, end]);
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect.poll(async () => (await snapshot()).cable.geometry.coordinates.length).toBe(3);
  const result = await snapshot();
  expect(result.cable.name).toBe('Cabo revisado');
  expect(result.cable.geometry.coordinates[0]).toEqual(origin);
  expect(result.cable.geometry.coordinates[2]).toEqual(end);
  expect(result.cable.geometry.coordinates[1][1]).toBeLessThan(center[1] - .0001);
  expect([result.cable.origin_asset_id, result.cable.destination_asset_id]).toEqual([ctoA, ctoZ]);
  expect(result.fibers).toEqual(original.fibers);
  expect(result.countLinks).toBe(original.countLinks);

  await add('assets', { kind: 'cto', code: `CTO-COINCIDENTE-${tag}`, name: 'Outra caixa no mesmo poste', point: origin, mount_id: poleA, cto_capacity: 4 });
  await page.reload();
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false');
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  await panel.getByRole('combobox', { name: 'Categoria' }).selectOption('cable');
  await panel.getByLabel('Filtrar cadastros').fill(code);
  await panel.getByRole('button', { name: `Abrir diagrama · ${code}` }).click();
  await dialog.getByRole('button', { name: 'Vincular pontas' }).click();
  await panel.getByRole('button', { name: 'Escolher CTO ou caixa no mapa para a origem' }).click();
  await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 17 }), origin);
  await clickOnMap(page, origin);
  await expect(page.getByRole('alert')).toContainText('Há mais de uma caixa neste ponto.');
  await page.getByRole('button', { name: 'Cancelar escolha da ponta' }).click();
  await expect(panel.getByRole('combobox', { name: 'Origem do cabo' })).toHaveValue(`asset:${ctoA}`);
});
