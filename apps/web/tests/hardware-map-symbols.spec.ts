import { expect, test } from '@playwright/test';

test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');

test('mostra chassis e equipamentos diferentes, inclusive um modelo desconhecido', async ({ page }, testInfo) => {
  const root = '/api/v1/inventory';
  const tag = Date.now();
  const devices = [
    { kind: 'olt', vendor: 'Huawei', model: 'MA5800-X2', sprite: 'hw:olt:rack:default' },
    { kind: 'olt', vendor: 'Huawei', model: 'MA5800-X17', sprite: 'hw:olt:modular:default' },
    { kind: 'olt', vendor: 'ZTE', model: 'C620', sprite: 'hw:olt:rack:default' },
    { kind: 'olt', vendor: 'Marca Teste', model: 'Modelo não listado', sprite: 'hw:olt:compact:default' },
    { kind: 'rack', slot_count: 24, sprite: 'hw:rack:compact:default' },
    { kind: 'switch', marker_color: 'purple', sprite: 'hw:switch:rack:purple' },
    { kind: 'router', vendor: 'MikroTik', model: 'CCR2116-12G-4S+', sprite: 'hw:router:rack:default' },
    { kind: 'router', vendor: 'MikroTik', model: 'RB5009UG+S+IN', sprite: 'hw:router:compact:default' },
  ];
  const points = devices.map((_, i) => [-46.706 + (i % 4) * 0.001, -23.601 + Math.floor(i / 4) * 0.00095]);
  const codes = devices.map((_, i) => `HARDWARE-${tag}-${i}`);
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  for (const [i, { sprite, ...device }] of devices.entries()) {
    const reply = await page.request.post(root + '/assets', { data: { ...device, code: codes[i], point: points[i], name: codes[i] } });
    expect(reply.status(), await reply.text()).toBe(201);
  }
  async function showMap() {
    await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
    await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false');
    await page.evaluate(() => (window as any).__soulMap.jumpTo({ center: [-46.7045, -23.6005], zoom: 17 }));
  }
  function render() {
    return page.evaluate(({ points, codes }) => {
      const map = (window as any).__soulMap;
      return points.map((point, i) => {
        const hit = map.queryRenderedFeatures(map.project(point), { layers: ['noc-marker'] })
          .find((f: any) => f.properties.name === codes[i]);
        return hit && map.hasImage(hit.properties.marker_icon) ? hit.properties.marker_icon : null;
      });
    }, { points, codes });
  }
  await page.goto('/');
  await showMap();
  const expected = devices.map(d => d.sprite);
  await expect.poll(render).toEqual(expected);
  await page.screenshot({ path: testInfo.outputPath('equipamentos.png') });

  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await panel.getByLabel('Categoria').selectOption('olt');
  await panel.getByLabel('Filtrar cadastros').fill(codes[3]);
  await panel.getByRole('button', { name: `Editar ${codes[3]}` }).click();
  await panel.getByLabel('Formato do ícone no mapa').selectOption('modular');
  await panel.getByLabel('Cor do ícone no mapa').selectOption('red');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(panel.getByText('Cadastro salvo.', { exact: true })).toBeVisible();
  expected[3] = 'hw:olt:modular:red';
  await page.reload();
  await showMap();
  await expect.poll(render).toEqual(expected);
});
