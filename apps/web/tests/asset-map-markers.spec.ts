import { expect, test } from '@playwright/test';

test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');

test('mostra os três ícones no mapa e permite trocar e restaurar a cor', async ({ page }, testInfo) => {
  const base = '/api/v1/inventory';
  const tag = Date.now();
  const positions = [[-46.7065, -23.5907], [-46.7045, -23.5907], [-46.7025, -23.5907]];
  const center = positions[1];
  const codes = ['cto', 'splice', 'ont'].map(kind => `ICONE-${kind}-${tag}`);
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());

  async function create(kind: string, code: string, point: number[], extra = {}) {
    const reply = await page.request.post(base + '/assets', { data: { code, kind, point, name: code, ...extra } });
    expect(reply.status(), await reply.text()).toBe(201);
    return (await reply.json()).id;
  }
  const pole = await create('pole', `ICONE-POSTE-${tag}`, center);
  await create('cto', codes[0], positions[0], { mount_id: pole, marker_color: 'blue' });
  await create('splice', codes[1], positions[1], { mount_id: pole, marker_color: 'orange' });
  await create('ont', codes[2], positions[2], { marker_color: 'white' });

  async function showMap() {
    await page.getByRole('switch', { name: 'Postes', exact: true }).uncheck();
    await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
    await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false');
    await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 17 }), center);
  }
  function markers() {
    return page.evaluate(({ positions, codes }) => {
      const map = (window as any).__soulMap;
      return positions.map((point, index) => {
        const feature = map.queryRenderedFeatures(map.project(point), { layers: ['noc-marker'] })
          .find((f: any) => f.properties.name === codes[index]);
        return feature && map.hasImage(feature.properties.marker_icon)
          ? [feature.properties.kind, feature.properties.marker_icon, feature.properties.operational_status ?? null] : null;
      });
    }, { positions, codes });
  }
  await page.goto('/');
  await showMap();
  const initial = [['cto', 'cto-blue', null], ['splice', 'splice-orange', null], ['ont', 'ont-white', 'unavailable']];
  await expect.poll(markers).toEqual(initial);
  await page.screenshot({ path: testInfo.outputPath('icones-opticos.png') });

  async function editClosure() {
    const pixel = await page.evaluate(point => {
      const p = (window as any).__soulMap.project(point);
      return { x: p.x, y: p.y };
    }, center);
    await page.getByTestId('map-canvas').locator('canvas').click({ button: 'right', position: pixel });
    await page.getByRole('menu', { name: 'Menu do elemento' }).getByRole('menuitem', { name: 'Editar', exact: true }).click();
    return page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  }
  let panel = await editClosure();
  const selector = 'Cor do ícone no mapa';
  await expect(panel.getByLabel(selector)).toHaveValue('orange');
  await panel.getByLabel(selector).selectOption('purple');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(panel.getByText('Cadastro salvo.', { exact: true })).toBeVisible();
  await page.reload();
  await showMap();
  await expect.poll(markers).toEqual([initial[0], ['splice', 'splice-purple', null], initial[2]]);
  panel = await editClosure();
  await panel.getByLabel(selector).selectOption('');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(panel.getByText('Cadastro salvo.', { exact: true })).toBeVisible();
  await expect.poll(async () => (await (await page.request.get(base)).json()).assets
    .find((record: { code: string }) => record.code === codes[1])?.marker_color).toBeNull();
});

test('no celular a cor também pode ser trocada pelo Inventário', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = '/api/v1/inventory';
  const code = 'ONT-COR-' + Date.now();
  const created = await page.request.post(api + '/assets', { data: {
    code, kind: 'ont', name: 'ONU fictícia', point: [-46.704, -23.598],
  } });
  expect(created.status(), await created.text()).toBe(201);
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await panel.getByLabel('Categoria').selectOption('ont');
  await panel.getByLabel('Filtrar cadastros').fill(code);
  await panel.getByRole('button', { name: `Editar ${code}` }).click();
  await panel.getByLabel('Cor do ícone no mapa').selectOption('green');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(panel.getByText('Cadastro salvo.', { exact: true })).toBeVisible();
  const saved = (await (await page.request.get(api)).json()).assets.find((record: { code: string }) => record.code === code);
  expect(saved.marker_color).toBe('green');
});
