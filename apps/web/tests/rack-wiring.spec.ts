import { expect, test } from '@playwright/test';

test('mostra a prévia no rack, salva só sob confirmação e desenha o cordão real', async ({ page }, testInfo) => {
  const coordinates = [-46.64, -23.55];
  const record = { name: '', notes: '', site_id: 1, geometry: { type: 'Point', coordinates } };
  const asset = { ...record, mount_id: null, slot: null, vendor: null, model: null };
  const links: Record<string, unknown>[] = [];
  const inventory = {
    sites: [{ ...record, id: 1, name: 'POP de teste', code: 'POP-CORDOES' }],
    assets: [
      { ...asset, id: 2, name: 'Rack', kind: 'rack', code: 'RK-01', capacity: 10, slot_count: 10 },
      { ...asset, id: 3, kind: 'olt', code: 'OLT-TESTE', mount_id: 2, slot: 8 },
      { ...asset, id: 4, kind: 'dio', code: 'DIO-TESTE', mount_id: 2, slot: 4 },
      { ...asset, id: 5, kind: 'switch', code: 'SW-TESTE', mount_id: 2, slot: 1 },
    ],
    ports: [
      { id: 10, asset_id: 3, label: 'PON 1', kind: 'pon', direction: 'out' },
      { id: 11, asset_id: 3, label: 'PON 2', kind: 'pon', direction: 'out' },
      { id: 12, asset_id: 4, label: 'Frente 01', kind: 'optical', direction: 'in' },
      { id: 13, asset_id: 5, label: 'RJ45 1', kind: 'ethernet', direction: 'in' },
    ],
    cables: [], cable_templates: [], fibers: [], links, customers: [], services: [], ctos: [], backbone: [],
    equipment_templates: [{ id: 40, code: 'COR-FICTICIO', name: 'Cordão OS2 SC-APC', kind: 'patch_cord',
      ports: [{ kind: 'optical', direction: 'in' }, { kind: 'optical', direction: 'out' }] }],
  };
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/inventory/links', async route => {
    expect(route.request().method()).toBe('POST');
    const payload = route.request().postDataJSON();
    expect(payload).toMatchObject({ kind: 'patch', upstream_port_id: 10, downstream_port_id: 12, cord_template_id: 40,
      fiber_id: null, notes: 'Cordão 2 m' });
    links.push({ id: 77, ...payload, cord_model_name: 'Cordão OS2 SC-APC' });
    await route.fulfill({ status: 201, json: { id: 77 } });
  });
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(center => (window as any).__soulMap.jumpTo({ center, zoom: 17 }), coordinates);
  await expect.poll(() => page.evaluate(p => {
    const instance = (window as any).__soulMap;
    return instance.queryRenderedFeatures(instance.project(p), { layers: ['noc-pop-site', 'noc-marker'] })[0]?.properties.name === 'POP-CORDOES';
  }, coordinates)).toBe(true);
  await map.locator('canvas').click();
  await page.getByRole('button', { name: 'Cabeamento', exact: true }).click();
  const board = page.getByRole('region', { name: 'Editor de cabeamento do rack' });
  await board.getByLabel('Buscar modelo').fill('SC-APC');
  await board.getByLabel('Modelo do cordão').selectOption('40');
  const from = board.getByRole('button', { name: 'OLT-TESTE · PON 1 · sem vínculo' });
  const to = board.getByRole('button', { name: 'DIO-TESTE · Frente 01 · sem vínculo' });
  await from.click();
  await board.getByRole('button', { name: /RJ45 1/ }).click();
  await expect(board.getByRole('alert')).toContainText('entrada óptica livre');
  await expect(board.getByRole('button', { name: 'Confirmar ligação' })).toBeDisabled();
  await to.click();
  await expect(board.locator('path[data-wire-draft]')).toBeVisible();
  expect(links).toHaveLength(0);
  await board.getByRole('button', { name: 'Limpar seleção' }).click();
  await expect(board.locator('path[data-wire-draft]')).toHaveCount(0);
  await from.click();
  await to.click();
  await board.getByLabel('Documentação opcional').fill('Cordão 2 m');
  await board.getByRole('button', { name: 'Confirmar ligação' }).click();
  await expect(board).toContainText('Ligação registrada no inventário.');
  await expect(board.locator('path[data-wire-link="77"]')).toBeVisible();
  await expect(board).toContainText('Cordão OS2 SC-APC');
  await board.screenshot({ path: testInfo.outputPath('rack-cabeamento.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(board.getByRole('button', { name: /OLT-TESTE · PON 1 · vinculada/ })).toBeVisible();
  await page.getByRole('button', { name: 'Traseira', exact: true }).click();
  await expect(board.locator('path[data-wire-link]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Esquema óptico', exact: true }).click();
  await expect(page.locator('path[data-edge="edge:77"]')).toHaveCount(1);
});
