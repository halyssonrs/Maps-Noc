import { expect, test } from '@playwright/test';

test('abre uma folha técnica pelo mapa com splitters e fibras ligadas de verdade', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer PostgreSQL/PostGIS descartável.');
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  const api = '/api/v1/inventory', tag = Date.now();
  const a = [-46.69, -23.52], center = [-46.685, -23.52], z = [-46.68, -23.52];
  async function add(path: string, data: object) {
    const response = await page.request.post(api + path, { data });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()).id as number;
  }
  const poleCode = `POSTE-ESQUEMA-${tag}`, boxCode = `CTO-ESQUEMA-${tag}`;
  const pole = await add('/assets', { code: poleCode, kind: 'pole', name: 'Suporte fictício', point: center });
  const box = await add('/assets', { code: boxCode, kind: 'cto', name: 'Caixa de validação', point: center,
    cto_capacity: 8, mount_id: pole, model: 'Modelo de teste' });
  const olt = await add('/assets', { code: `OLT-TEC-${tag}`, kind: 'olt', name: 'OLT fictícia', point: a });
  const onu = await add('/assets', { code: `ONU-TEC-${tag}`, kind: 'ont', name: 'ONU fictícia', point: z });
  const pon = await add('/ports', { asset_id: olt, kind: 'pon', direction: 'out', label: 'PON-1' });
  const end = await add('/ports', { asset_id: onu, kind: 'optical', direction: 'in', label: 'IN' });

  const cableIn = `FEEDER-TEC-${tag}`, cableOut = `DROP-TEC-${tag}`;
  const feeder = await add('/cables', { code: cableIn, name: 'Cabo de entrada', line: [a, center], strand_count: 144, tube_count: 12,
    origin_asset_id: olt, destination_asset_id: box });
  const drop = await add('/cables', { code: cableOut, name: 'Cabo de saída', line: [center, z], strand_count: 4, tube_count: 1,
    origin_asset_id: box, destination_asset_id: onu });
  const snapshot = await (await page.request.get(api)).json();
  const fiber = (cable: number, strand: number) => snapshot.fibers.find((item: { cable_id: number; strand: number }) =>
    item.cable_id === cable && item.strand === strand).id;
  const layout = await (await page.request.get(`${api}/splice-editor/${box}`)).json();
  const save = await page.request.post(`${api}/splice-editor/${box}`, { data: { revision: layout.revision, positions: {}, actions: [
    { op: 'add', client_id: 'split-1', code: `SPL-A-${tag}`, name: 'Splitter principal', profile: { mode: 'balanced', outputs: 8, shares: [], excess_db: 0.5 } },
    { op: 'add', client_id: 'split-2', code: `SPL-B-${tag}`, name: 'Splitter em cascata', profile: { mode: 'unbalanced', outputs: 2, shares: [10, 90], excess_db: 0.5 } },
    { op: 'connect', source: { kind: 'fiber', fiber_id: fiber(feeder, 144), remote_port_id: pon }, target: { kind: 'draft', client_id: 'split-1', index: 0 } },
    { op: 'connect', source: { kind: 'draft', client_id: 'split-1', index: 2 }, target: { kind: 'draft', client_id: 'split-2', index: 0 } },
    { op: 'connect', source: { kind: 'draft', client_id: 'split-2', index: 2 }, target: { kind: 'fiber', fiber_id: fiber(drop, 1), remote_port_id: end } },
  ] } });
  expect(save.status(), await save.text()).toBe(200);

  await page.goto('/');
  await page.getByRole('switch', { name: 'Postes', exact: true }).uncheck();
  await page.getByRole('switch', { name: 'Splitters', exact: true }).uncheck();
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 17 }), center);
  await expect.poll(() => page.evaluate(({ point, code }) => {
    const map = (window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(point)).some((feature: any) => feature.properties.name === code);
  }, { point: center, code: boxCode })).toBe(true);
  await map.locator('canvas').click();

  const sheet = page.getByRole('region', { name: 'Esquema técnico de conexões' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText(poleCode);
  await expect(sheet).toContainText('Modelo de teste');
  await expect(sheet).toContainText('2 cabos');
  await expect(sheet).toContainText('2 splitters');
  await expect(sheet).toContainText('1:2 · 10% / 90%');
  await expect(sheet.getByRole('img', { name: /Diagrama de fibras e portas/ })).toBeVisible();
  await expect(sheet.locator('[data-edge]')).toHaveCount(3);
  await expect(sheet.locator('[data-terminal="FO 144"]')).toHaveAttribute('data-status', 'Ligada');
  await expect(sheet.locator('[data-terminal="FO 100"]')).toHaveCount(0);
  if (process.env.SOUL_CTO_SHEET_SCREENSHOT) await page.screenshot({ path: process.env.SOUL_CTO_SHEET_SCREENSHOT });
  await sheet.getByRole('button', { name: /^Mostrar todas as fibras/ }).click();
  await expect(sheet.locator('[data-terminal="FO 100"]')).toHaveAttribute('data-status', 'Livre');
  await sheet.getByRole('button', { name: 'Recolher fibras livres' }).click();
  const highlight = sheet.getByRole('combobox', { name: 'Realçar ligação' });
  await highlight.selectOption({ index: 2 });
  await expect(sheet.locator('[data-edge][data-highlight="true"]')).toHaveCount(1);
  await expect(sheet.locator('[data-active-port="true"]')).toHaveCount(2);

  const editor = page.getByRole('region', { name: 'Editor visual de fusões ópticas' });
  await editor.getByRole('button', { name: 'Editar fusões', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(editor.locator('.react-flow__edge')).toHaveCount(3);
  await editor.getByRole('button', { name: 'Esquema técnico', exact: true }).click();
  await expect(sheet.locator('[data-edge]')).toHaveCount(3);
});
