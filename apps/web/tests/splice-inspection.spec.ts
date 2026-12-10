import { expect, test, type Page } from '@playwright/test';

const api = '/api/v1/inventory';
const position = (kind: 'cto' | 'splice', longitude = -45.55) => [longitude, kind === 'cto' ? -23.55 : -23.561];

async function clickBox(page: Page, code: string, kind: 'cto' | 'splice') {
  const center = position(kind);
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  const layers = page.getByRole('button', { name: 'Mostrar camadas' });
  const narrow = (page.viewportSize()?.width ?? 1280) <= 900;
  if (narrow) await layers.click();
  await page.getByRole('switch', { name: 'Postes', exact: true }).uncheck();
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  if (narrow) await page.getByRole('button', { name: 'Fechar camadas' }).click();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 17 }), center);
  await expect.poll(() => page.evaluate(({ point, code }) => {
    const map = (window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(point)).some((feature: any) => feature.properties.name === code);
  }, { point: center, code })).toBe(true);
  await map.locator('canvas').click();
  const editor = page.getByRole('region', { name: 'Editor visual de fusões ópticas' });
  await expect(editor.getByRole('heading', { level: 1 })).toContainText(code);
  const scheme = editor.getByRole('region', { name: 'Esquema técnico de conexões' });
  await expect(scheme).toContainText('Cabos vinculados. Ainda não há ligações ópticas salvas nesta caixa.');
  await expect(scheme.locator('[data-edge]')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Editar fusões', exact: true }).click();
  return editor;
}

async function seed(page: Page, kind: 'cto' | 'splice') {
  const center = position(kind), a = position(kind, -45.555), z = position(kind, -45.545);
  const tag = Date.now();
  const code = (prefix: string) => `${prefix}-GUIA-${tag}`;
  async function post(endpoint: string, data: object) {
    const response = await page.request.post(`${api}/${endpoint}`, { data });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()).id as number;
  }
  const pole = await post('assets', { code: code('POSTE'), name: 'Poste fictício', point: center, kind: 'pole' });
  const enclosureCode = code(kind === 'cto' ? 'CTO' : 'CEO');
  const enclosure = await post('assets', { code: enclosureCode, name: 'Caixa fictícia', point: center, kind, mount_id: pole, ...(kind === 'cto' ? { cto_capacity: 4 } : {}) });
  const olt = await post('assets', { code: code('OLT'), name: 'OLT fictícia', point: a, kind: 'olt' });
  const onu = await post('assets', { code: code('ONU'), name: 'ONU fictícia', point: z, kind: 'ont' });
  const pon = await post('ports', { asset_id: olt, kind: 'pon', direction: 'out', label: 'PON-LIVRE' });
  const ponUsed = await post('ports', { asset_id: olt, kind: 'pon', direction: 'out', label: 'PON-OCUPADA' });
  const ont = await post('ports', { asset_id: onu, kind: 'optical', direction: 'in', label: 'OPT-LIVRE' });
  const ontUsed = await post('ports', { asset_id: onu, kind: 'optical', direction: 'in', label: 'OPT-OCUPADA' });
  const inCode = code('CABO-ENTRADA'), outCode = code('CABO-SAIDA');
  const inCable = await post('cables', { code: inCode, name: 'Cabo de entrada fictício', line: [a, center], strand_count: 2, tube_count: 1, origin_asset_id: olt, destination_asset_id: enclosure });
  const outCable = await post('cables', { code: outCode, name: 'Cabo de saída fictício', line: [center, z], strand_count: 2, tube_count: 1, origin_asset_id: enclosure, destination_asset_id: onu });
  const other = await post('cables', { code: code('OUTRA-ROTA'), name: 'Outra rota fictícia', line: [a, z], strand_count: 1, origin_asset_id: olt, destination_asset_id: onu });
  const snapshot = await (await page.request.get(api)).json();
  const fiber = (cable: number) => snapshot.fibers.find((row: { cable_id: number; strand: number }) => row.cable_id === cable && row.strand === 1).id;
  await post('links', { kind: 'fiber', upstream_port_id: ponUsed, downstream_port_id: ontUsed, fiber_id: fiber(other) });
  const splitterCode = code('SPL');
  const layout = await (await page.request.get(`${api}/splice-editor/${enclosure}`)).json();
  const saved = await page.request.post(`${api}/splice-editor/${enclosure}`, { data: {
    revision: layout.revision, positions: {}, actions: [{ op: 'add', client_id: 'split-guide', code: splitterCode, name: 'Splitter guia',
      profile: { mode: 'balanced', outputs: 2, shares: [], excess_db: 0.5 } }],
  } });
  expect(saved.status(), await saved.text()).toBe(200);
  return { enclosureCode, inCode, outCode, pon, ont, ponUsed, ontUsed, inFiber: fiber(inCable), outFiber: fiber(outCable) };
}

test('abre CTO, seleciona duas fibras, bloqueia portas ocupadas e grava uma fusão de verdade', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');
  const fixture = await seed(page, 'cto');
  const editor = await clickBox(page, fixture.enclosureCode, 'cto');
  const panel = editor.getByRole('region', { name: 'Visão da caixa' });
  await expect(panel).toContainText('1 de entrada');
  await expect(panel).toContainText('1 de saída');
  await expect(panel).not.toContainText('OUTRA-ROTA');
  const ports = panel.getByRole('group', { name: 'Splitters e portas' });
  await ports.locator('summary').filter({ hasText: 'Splitter guia' }).click();
  await expect(ports.getByRole('button', { name: 'Usar IN como destino' })).toBeEnabled();
  await expect(ports.getByRole('button', { name: /^Usar OUT-1(?: · [0-9.,]+%)? como origem$/ })).toBeEnabled();

  const cables = panel.getByRole('group', { name: 'Cabos da caixa' });
  const inCable = cables.locator(':scope > details').filter({ hasText: fixture.inCode });
  const outCable = cables.locator(':scope > details').filter({ hasText: fixture.outCode });
  await inCable.locator('summary').filter({ hasText: fixture.inCode }).click();
  await inCable.locator('summary').filter({ hasText: /^Tubo 1/ }).click();
  const incoming = inCable.getByRole('button', { name: 'Usar FO 1 como origem' });
  await incoming.click();
  await expect(incoming).toHaveAttribute('aria-pressed', 'true');
  await outCable.locator('summary').filter({ hasText: fixture.outCode }).click();
  await outCable.locator('summary').filter({ hasText: /^Tubo 1/ }).click();
  await outCable.getByRole('button', { name: 'Usar FO 1 como destino' }).click();
  await expect(editor.getByText('Fusão de fibras', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'Conectar terminais' }).click();
  const remoteIn = editor.getByRole('combobox', { name: 'Porta remota da origem · FO 1', exact: true });
  const remoteOut = editor.getByRole('combobox', { name: 'Porta remota do destino · FO 1', exact: true });
  await expect(remoteIn.locator(`option[value="${fixture.ponUsed}"]`)).toBeDisabled();
  await expect(remoteOut.locator(`option[value="${fixture.ontUsed}"]`)).toBeDisabled();
  await remoteIn.selectOption(String(fixture.pon));
  await remoteOut.selectOption(String(fixture.ont));
  await editor.getByRole('button', { name: 'Confirmar terminais' }).click();
  const links = panel.getByRole('group', { name: 'Fusões e ligações' });
  await links.locator('summary').click();
  await expect(links.getByText('Fusão · Rascunho', { exact: true })).toBeVisible();
  const notSaved = await (await page.request.get(api)).json();
  expect(notSaved.links.some((link: { fiber_id: number }) => link.fiber_id === fixture.inFiber)).toBe(false);
  await editor.getByRole('button', { name: 'Salvar diagrama' }).click();
  await expect(editor.getByText('Diagrama salvo.', { exact: true })).toBeVisible();
  await expect(links.getByText('Fusão · Salva', { exact: true })).toBeVisible();
  await expect(links).toContainText(`${fixture.inCode} · FO 1 → ${fixture.outCode} · FO 1`);
  await expect(incoming).toBeDisabled();
  const saved = await (await page.request.get(api)).json();
  const entry = saved.links.find((link: { fiber_id: number }) => link.fiber_id === fixture.inFiber);
  const exit = saved.links.find((link: { fiber_id: number }) => link.fiber_id === fixture.outFiber);
  expect(saved.links).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'patch', splice_in_edge_id: entry.id, splice_out_edge_id: exit.id })]));
  if (process.env.SOUL_BOX_SCREENSHOT) await editor.screenshot({ path: process.env.SOUL_BOX_SCREENSHOT });
});

test('abre uma caixa de emenda no mapa e lista entrada e saída em tela estreita', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');
  await page.setViewportSize({ width: 420, height: 850 });
  const fixture = await seed(page, 'splice');
  const editor = await clickBox(page, fixture.enclosureCode, 'splice');
  const panel = editor.getByRole('region', { name: 'Visão da caixa' });
  await expect(panel.locator('summary').filter({ hasText: fixture.inCode })).toContainText('Entrada');
  await expect(panel.locator('summary').filter({ hasText: fixture.outCode })).toContainText('Saída');
  await panel.locator('summary').filter({ hasText: fixture.outCode }).click();
  await expect(panel.getByRole('button', { name: `Ver cabo ${fixture.outCode}` })).toBeVisible();
  expect(await editor.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});
