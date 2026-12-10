import { expect, test } from '@playwright/test';

test.skip(!process.env.SOUL_TEST_INVENTORY, 'Requer API e banco descartável.');

test('encontra splitters no catálogo e instala um modelo FBT pela CTO', async ({ page }, testInfo) => {
  const tag = Date.now();
  const base = '/api/v1/inventory';
  const point = [-46.65, -23.53];
  const ctoCode = `CTO-SPL-${tag}`;
  const splitterCode = `TESTE-SPL-${tag}`;
  async function create(code: string, kind: string, attrs = {}) {
    const response = await page.request.post(base + '/assets', { data: { code, name: code, kind, point, ...attrs } });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()).id;
  }
  const pole = await create(`POSTE-SPL-${tag}`, 'pole');
  await create(ctoCode, 'cto', { mount_id: pole, cto_capacity: 8 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await panel.getByRole('button', { name: 'Catálogo', exact: true }).click();
  await panel.getByLabel('Tipo de catálogo').selectOption('equipment');
  const search = panel.getByLabel('Pesquisar código, fabricante ou modelo');
  await search.fill('SPL-PLC-1X12');
  await expect(panel.getByRole('article').filter({ hasText: /SPL-PLC-1X12 ·/ })).toContainText('Balanceado');
  await search.fill('SPL-PLC-2X128');
  await expect(panel.getByRole('article').filter({ hasText: 'SPL-PLC-2X128' })).toContainText('Sem divisão automática');

  await page.goto('/');
  await page.getByRole('switch', { name: 'Postes', exact: true }).uncheck();
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 17 }), point);
  await expect.poll(() => page.evaluate(({ point, ctoCode }) => {
    const map = (window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(point)).some((feature: any) => feature.properties.name === ctoCode);
  }, { point, ctoCode })).toBe(true);
  await map.locator('canvas').click();
  const editor = page.getByRole('region', { name: 'Editor visual de fusões ópticas' });
  await editor.getByRole('button', { name: 'Editar fusões', exact: true }).click();
  await editor.getByRole('button', { name: 'Splitter', exact: true }).click();
  const form = editor.getByRole('form', { name: 'Adicionar splitter' });
  const select = form.getByLabel('Modelo de splitter do catálogo');
  const option = select.locator('option').filter({ hasText: 'SPL-FBT-1X2-5-95' });
  await select.selectOption({ value: (await option.getAttribute('value'))! });
  await form.getByLabel('Código do splitter').fill(splitterCode);
  await form.getByLabel('Nome do splitter').fill('Teste FBT 5/95');
  await expect(form.getByLabel('Perda excedente (dB)')).toHaveValue('');
  await page.screenshot({ path: testInfo.outputPath('splitter-catalogo-cto.png') });
  await form.getByRole('button', { name: 'Aplicar ao rascunho' }).click();
  await expect(editor.getByText('OUT-1 · 5%', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'Salvar diagrama' }).click();
  await expect(editor.getByRole('status')).toContainText('Diagrama salvo.');
  const snapshot = await (await page.request.get(base)).json();
  expect(snapshot.assets.find((item: { code: string }) => item.code === splitterCode)?.splitter_profile)
    .toEqual({ mode: 'unbalanced', outputs: 2, shares: [5, 95], excess_db: null });
});
