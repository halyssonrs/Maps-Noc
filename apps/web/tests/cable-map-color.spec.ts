import { expect, test } from '@playwright/test';

test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');

test('diferencia capacidades e mantém uma cor personalizada após recarregar', async ({ page }, testInfo) => {
  const capacities = [[6, '#facc15'], [12, '#22c55e'], [24, '#3b82f6'], [36, '#ffffff'], [48, '#ef4444'], [72, '#46d6e7']] as const;
  const api = '/api/v1/inventory';
  const tag = Date.now();
  const lats = capacities.map((_, index) => -23.595 + 0.0006 * index);
  const center = [-46.705, lats[3]];
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  for (const [index, [capacity]] of capacities.entries()) {
    const response = await page.request.post(api + '/cables', { data: {
      code: `COR-${tag}-${capacity}`, name: 'Cabo fictício', strand_count: capacity,
      line: [[-46.707, lats[index]], [-46.703, lats[index]]],
    } });
    expect(response.status(), await response.text()).toBe(201);
  }

  async function showMap() {
    await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false');
    await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 16 }), center);
  }
  async function renderedColor(capacity: number) {
    const point = [-46.705, lats[capacities.findIndex(([n]) => n === capacity)]];
    return page.evaluate(({ point, code }) => {
      const map = (window as any).__soulMap;
      if (!map.getLayer('noc-connection')) return null;
      return map.queryRenderedFeatures(map.project(point), { layers: ['noc-connection'] })
        .find((feature: any) => feature.properties.name === code)?.properties.map_color ?? null;
    }, { point, code: `COR-${tag}-${capacity}` });
  }
  await page.goto('/');
  await showMap();
  for (const [capacity, color] of capacities) await expect.poll(() => renderedColor(capacity)).toBe(color);
  await expect(page.getByLabel('36 fibras: branco')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('cores-no-mapa.png') });
  const code = `COR-${tag}-36`;

  async function openCableEditor() {
    await showMap();
    const position = await page.evaluate(point => {
      const pixel = (window as any).__soulMap.project(point);
      return { x: pixel.x, y: pixel.y };
    }, center);
    await page.getByTestId('map-canvas').locator('canvas').click({ position });
    await page.getByRole('dialog', { name: `Diagrama do cabo · ${code}` }).getByRole('button', { name: 'Editar cabo', exact: true }).click();
    return page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  }
  let panel = await openCableEditor();
  const selector = 'Cor do cabo no mapa';
  await panel.getByLabel(selector).selectOption('custom');
  await panel.getByLabel('Escolher cor do cabo').fill('#a855f7');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(panel.getByText('Cadastro salvo.', { exact: true })).toBeVisible();
  await page.reload();
  await showMap();
  await expect.poll(() => renderedColor(36)).toBe('#a855f7');
  await expect.poll(() => renderedColor(12)).toBe('#22c55e');
  panel = await openCableEditor();
  await expect(panel.getByLabel('Escolher cor do cabo')).toHaveValue('#a855f7');
  await panel.getByLabel(selector).selectOption('auto');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(panel.getByText('Cadastro salvo.', { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const snapshot = await (await page.request.get(api)).json();
    return snapshot.cables.find((c: { code: string }) => c.code === code)?.map_color;
  }).toBeNull();
});
