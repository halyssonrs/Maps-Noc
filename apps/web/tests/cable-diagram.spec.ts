import { expect, test, type Page } from '@playwright/test';

const base = '/api/v1/inventory';
const start = [-46.672, -23.53], middle = [-46.667, -23.53], box = [-46.662, -23.53], onu = [-46.656, -23.532];
const point = (coordinates: number[]) => ({ type: 'Point', coordinates });
const asset = (id: number, code: string, kind: string, coordinates: number[], mount_id = null as number | null) =>
  ({ id, code, name: code, kind, mount_id, site_id: null, geometry: point(coordinates) });
const port = (id: number, asset_id: number, label: string, direction: 'in' | 'out', kind = 'optical', editor_fiber_id?: number) =>
  ({ id, asset_id, label, direction, kind, editor_fiber_id });
const cable = (id: number, code: string, coordinates: number[][], origin_asset_id: number, destination_asset_id: number, tube_count: number, template_id?: number) =>
  ({ id, code, name: code, geometry: { type: 'LineString', coordinates }, origin_asset_id, destination_asset_id, tube_count, template_id, pole_ids: [] });
const fiber = (id: number, cable_id: number, strand: number) => ({ id, cable_id, strand, inventory_state: 'free' });
const link = (id: number, upstream_port_id: number, downstream_port_id: number, kind: string, fiber_id: number | null = null) =>
  ({ id, upstream_port_id, downstream_port_id, kind, fiber_id });

const data = {
  sites: [], customers: [], ctos: [], backbone: [], services: [], equipment_templates: [],
  cable_templates: [{ id: 1, color_standard: 'tia598', fibers_per_tube: 12 }],
  cables: [cable(1, 'TESTE-144FO', [start, middle], 10, 15, 12, 1),
    cable(2, 'TESTE-DISTRIB', [middle, box], 15, 20, 1),
    cable(3, 'TESTE-DROP', [box, onu], 20, 30, 1),
    cable(4, 'TESTE-SEM-VINCULO', [[-46.68, -23.52], [-46.66, -23.52]], 10, 20, 1)],
  assets: [asset(10, 'OLT-TESTE', 'olt', start), asset(15, 'CEO-TESTE', 'splice', middle),
    asset(20, 'CTO-TESTE', 'cto', box), asset(21, 'SPL-TESTE', 'splitter', box, 20), asset(30, 'ONU-TESTE', 'ont', onu)],
  ports: [port(1, 10, 'PON-01', 'out', 'pon'), port(2, 15, 'FO-IN-1', 'in', 'optical', 1),
    port(3, 15, 'FO-OUT-1', 'out', 'optical', 201), port(4, 21, 'IN', 'in'),
    port(5, 21, 'OUT-1', 'out'), port(6, 21, 'OUT-2', 'out'), port(7, 30, 'PON-IN', 'in')],
  fibers: [...Array.from({ length: 144 }, (_, i) => fiber(i + 1, 1, i + 1)), fiber(201, 2, 1), fiber(202, 3, 1), fiber(203, 4, 1)],
  links: [link(1, 1, 2, 'fiber', 1), { ...link(2, 2, 3, 'patch'), splice_in_edge_id: 1, splice_out_edge_id: 3 },
    link(3, 3, 4, 'fiber', 201), link(4, 4, 5, 'split'), link(5, 4, 6, 'split'), link(6, 5, 7, 'fiber', 202)],
};

async function open(page: Page, inventory = data) {
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({ status: 503, json: {} }));
  await page.route(`**${base}`, route => route.fulfill({ json: inventory }));
  await page.route(`**${base}/splice-editor/20`, route => route.fulfill({ json: { revision: 'teste', positions: {} } }));
  await page.goto('/');
}

test('opens a 144 FO cable from the map and traces recorded branches only', async ({ page }) => {
  await open(page);
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  const at = [-46.670, -23.53];
  const pointOnMap = await page.evaluate(at => {
    const map = (window as any).__soulMap;
    map.jumpTo({ center: at, zoom: 16 });
    const p = map.project(at);
    return { x: p.x, y: p.y };
  }, at);
  await expect.poll(() => page.evaluate(({ x, y }) => (window as any).__soulMap.queryRenderedFeatures([x, y])
    .some((feature: any) => feature.properties.name === 'TESTE-144FO'), pointOnMap)).toBe(true);
  await map.locator('canvas').click({ position: pointOnMap });
  const diagram = page.getByRole('dialog', { name: /TESTE-144FO/ });
  await expect(diagram).toBeVisible();
  await expect(diagram.getByText('TESTE-144FO · 144 FO · 12 tubos')).toBeVisible();
  const lastTube = diagram.getByRole('button', { name: /Tubo 12/ });
  await diagram.getByRole('button', { name: 'Abrir cabo', exact: true }).click();
  await expect(lastTube).toHaveAttribute('aria-expanded', 'true');
  await diagram.getByRole('button', { name: 'Recolher tubos' }).click();
  await diagram.getByRole('button', { name: /Tubo 1 .*FO/ }).first().click();
  await expect(lastTube).toHaveAttribute('aria-expanded', 'false');
  await lastTube.click();
  await diagram.getByRole('button', { name: /^Fibra 144/ }).click();
  await expect(diagram.getByText('Sem conexão óptica registrada para esta fibra.')).toBeVisible();
  await expect(diagram.getByRole('button', { name: 'Rastrear fibra' })).toHaveCount(0);
  await lastTube.click();
  await diagram.getByRole('button', { name: /^Fibra 1 Pos/ }).click();
  await expect(diagram.getByText('OLT-TESTE · PON-01', { exact: true })).toBeVisible();
  await expect(diagram.getByText(/Fusão com TESTE-DISTRIB · FO 1 → CEO-TESTE/)).toBeVisible();
  await diagram.getByRole('button', { name: 'Rastrear fibra' }).click();
  const trace = diagram.getByRole('region', { name: 'Caminho registrado' });
  await expect(trace).toContainText('ONU de destino: ONU-TESTE · PON-IN');
  await expect(trace).toContainText('Falta conexão registrada depois desta porta: SPL-TESTE · OUT-2');
  await expect(trace).toContainText('PON de origem: OLT-TESTE · PON-01');
  if (process.env.SOUL_CABLE_SCREENSHOT) await diagram.screenshot({ path: process.env.SOUL_CABLE_SCREENSHOT });
  await diagram.getByRole('button', { name: 'Mostrar caminho no mapa' }).click();
  await expect(diagram).toBeHidden();
  await expect(page.getByRole('button', { name: 'Limpar caminho óptico' })).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const data = await (window as any).__soulMap.getSource('noc-trace').getData();
    return data.features.filter((feature: any) => feature.geometry.type === 'LineString').map((feature: any) => feature.properties.cable).sort();
  })).toEqual(['TESTE-144FO', 'TESTE-DISTRIB', 'TESTE-DROP']);
  const mapTrace = page.getByRole('region', { name: 'Resultado do rastreio no mapa' });
  await expect(mapTrace).toContainText('TESTE-144FO · FO 1');
  await mapTrace.getByText('1 lacuna no cadastro', { exact: true }).click();
  await expect(mapTrace.getByText('Falta conexão registrada depois desta porta', { exact: true })).toBeVisible();
  expect(await page.evaluate(async () => {
    const map = (window as any).__soulMap;
    const source = await map.getSource('noc-trace').getData();
    return { gapLayer: Boolean(map.getLayer('noc-trace-gap')), labels: source.features
      .filter((feature: any) => feature.properties.kind === 'trace-gap').map((feature: any) => feature.properties.label) };
  })).toEqual({ gapLayer: true, labels: ['SPL-TESTE · OUT-2'] });
  await mapTrace.getByRole('button', { name: 'Localizar SPL-TESTE · OUT-2' }).click();
  await expect.poll(() => page.evaluate(([longitude, latitude]) => {
    const { lng, lat } = (window as any).__soulMap.getCenter();
    return Math.abs(lng - longitude) + Math.abs(lat - latitude);
  }, box)).toBeLessThan(0.00001);
});

test('opens the CTO editor from a cable and returns to the same fiber', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const inventory = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await inventory.getByRole('combobox', { name: 'Categoria' }).selectOption('cable');
  await inventory.getByRole('button', { name: 'Abrir diagrama · TESTE-DISTRIB' }).click();
  const diagram = page.getByRole('dialog', { name: /TESTE-DISTRIB/ });
  await diagram.getByRole('button', { name: /^Fibra 1 Pos/ }).click();
  await diagram.getByRole('button', { name: 'Abrir editor · CTO-TESTE' }).click();
  await expect(diagram).toBeHidden();
  const editor = page.getByRole('region', { name: 'Editor visual de fusões ópticas' });
  await expect(editor.getByRole('heading', { level: 1 })).toContainText('CTO-TESTE');
  await expect(editor.locator('[data-id="c:2"] .splice-terminal[data-focused="true"]')).toContainText('FO 1');
  await editor.getByText('Selecionar terminais', { exact: true }).click();
  await editor.getByLabel('Terminal de origem').selectOption('f:201:source');
  await editor.getByLabel('Terminal de destino').selectOption('p:4:target');
  await expect(editor.getByText('Um dos terminais selecionados já está ocupado.')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Conectar terminais' })).toBeDisabled();
  await editor.getByRole('button', { name: 'Abrir diagrama do cabo' }).click();
  await expect(diagram.getByRole('button', { name: /^Fibra 1 Pos/ })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(diagram).toBeHidden();
  await expect(editor.getByRole('button', { name: 'Abrir diagrama do cabo' })).toBeFocused();
});

test('traces an individual fiber from a CTO and shows only the selected direction', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const inventory = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await inventory.getByRole('combobox', { name: 'Categoria' }).selectOption('cable');
  await inventory.getByRole('button', { name: 'Abrir diagrama · TESTE-DISTRIB' }).click();
  const dialog = page.getByRole('dialog', { name: /TESTE-DISTRIB/ });
  await dialog.getByRole('button', { name: /^Fibra 1 Pos/ }).click();
  await dialog.getByRole('button', { name: 'Abrir editor · CTO-TESTE' }).click();

  const editor = page.getByRole('region', { name: 'Editor visual de fusões ópticas' });
  const panel = editor.getByRole('group', { name: 'Cabos da caixa' });
  const cable = panel.locator(':scope > details').filter({ hasText: 'TESTE-DISTRIB' });
  await cable.locator('summary').filter({ hasText: 'TESTE-DISTRIB' }).click();
  await cable.locator('summary').filter({ hasText: /^Tubo 1/ }).click();
  await cable.getByRole('button', { name: 'Rastrear FO 1', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /^Fibra 1 Pos/ })).toHaveAttribute('aria-pressed', 'true');

  const trace = dialog.getByRole('region', { name: 'Caminho registrado' });
  await expect(trace).toContainText('PON de origem: OLT-TESTE · PON-01');
  await expect(trace).toContainText('ONU de destino: ONU-TESTE · PON-IN');
  await trace.getByRole('combobox', { name: 'Sentido do rastreio' }).selectOption('upstream');
  await expect(trace).toContainText('PON de origem: OLT-TESTE · PON-01');
  await expect(trace).not.toContainText('SPL-TESTE · OUT-2');
  await trace.getByRole('button', { name: 'Mostrar caminho no mapa' }).click();

  const mapTrace = page.getByRole('region', { name: 'Resultado do rastreio no mapa' });
  await expect(mapTrace).toContainText('Até a OLT · caminho cadastrado');
  await expect(mapTrace).not.toContainText('lacuna no cadastro');
  await expect.poll(() => page.evaluate(async () => {
    const data = await (window as any).__soulMap.getSource('noc-trace').getData();
    return data.features.filter((feature: any) => feature.geometry.type === 'LineString').map((feature: any) => feature.properties.cable).sort();
  })).toEqual(['TESTE-144FO', 'TESTE-DISTRIB']);
});

test('keeps the cable diagram usable on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const inventory = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await inventory.getByRole('combobox', { name: 'Categoria' }).selectOption('cable');
  await inventory.getByRole('button', { name: 'Abrir diagrama · TESTE-SEM-VINCULO' }).click();
  const diagram = page.getByRole('dialog', { name: /TESTE-SEM-VINCULO/ });
  await diagram.getByRole('button', { name: /^Fibra 1 Pos/ }).click();
  await expect(diagram.getByText('Sem conexão óptica registrada para esta fibra.')).toBeVisible();
  expect(await diagram.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await diagram.getByRole('button', { name: 'Fechar diagrama do cabo' }).click();
  await expect(diagram).toBeHidden();
});

test('reads the actual API snapshot after registering a fusion in the test database', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  const tag = Date.now();
  const oltCode = `OLT-DIAGRAMA-${tag}`, boxCode = `CTO-DIAGRAMA-${tag}`, onuCode = `ONU-DIAGRAMA-${tag}`;
  const aCode = `CABO-DIAGRAMA-${tag}`, zCode = `DROP-DIAGRAMA-${tag}`;
  async function post(endpoint: string, body: object) {
    const response = await page.request.post(`${base}/${endpoint}`, { data: body });
    expect(response.status(), await response.text()).toBe(201);
    return (await response.json()).id as number;
  }
  const pole = await post('assets', { code: `POSTE-DIAGRAMA-${tag}`, name: 'Poste teste', kind: 'pole', point: box });
  const olt = await post('assets', { code: oltCode, name: 'OLT teste', kind: 'olt', point: start });
  const cto = await post('assets', { code: boxCode, name: 'CTO teste', kind: 'cto', mount_id: pole, cto_capacity: 4, point: box });
  const ont = await post('assets', { code: onuCode, name: 'ONU teste', kind: 'ont', point: onu });
  const from = await post('ports', { asset_id: olt, label: 'PON-01', kind: 'pon', direction: 'out' });
  const input = await post('ports', { asset_id: cto, label: 'IN', kind: 'optical', direction: 'in' });
  const output = await post('ports', { asset_id: cto, label: 'OUT', kind: 'optical', direction: 'out' });
  const to = await post('ports', { asset_id: ont, label: 'IN', kind: 'optical', direction: 'in' });
  const aCable = await post('cables', { code: aCode, name: 'Distribuição teste', line: [start, box], strand_count: 1, tube_count: 1 });
  const zCable = await post('cables', { code: zCode, name: 'Drop teste', line: [box, onu], strand_count: 1, tube_count: 1 });
  const snapshot = await (await page.request.get(base)).json();
  const aFiber = snapshot.fibers.find((item: { cable_id: number }) => item.cable_id === aCable).id;
  const zFiber = snapshot.fibers.find((item: { cable_id: number }) => item.cable_id === zCable).id;
  await post('links', { upstream_port_id: from, downstream_port_id: input, kind: 'fiber', fiber_id: aFiber });
  await post('links', { upstream_port_id: output, downstream_port_id: to, kind: 'fiber', fiber_id: zFiber });
  await post('fiber-splices', { upstream_fiber_id: aFiber, downstream_fiber_id: zFiber });

  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const inventory = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await inventory.getByRole('combobox', { name: 'Categoria' }).selectOption('cable');
  await inventory.getByLabel('Filtrar cadastros').fill(aCode);
  await inventory.getByRole('button', { name: `Abrir diagrama · ${aCode}` }).click();
  const dialog = page.getByRole('dialog', { name: `Diagrama do cabo · ${aCode}` });
  await dialog.getByRole('button', { name: /^Fibra 1 Pos/ }).click();
  await expect(dialog.getByText(`Fusão com ${zCode} · FO 1 → ${boxCode} · OUT`)).toBeVisible();
  await dialog.getByRole('button', { name: 'Rastrear fibra' }).click();
  const path = dialog.getByRole('region', { name: 'Caminho registrado' });
  await expect(path).toContainText(`PON de origem: ${oltCode} · PON-01`);
  await expect(path).toContainText(`ONU de destino: ${onuCode} · IN`);
});


test('abre os tubos e registra a fusão local com pontas passivas ainda sem terminação', async ({ page }, testInfo) => {
  const inventory = structuredClone(data);
  inventory.assets.push(asset(40, 'CEO-REMOTA-A', 'splice', [-46.68, -23.53]), asset(41, 'CEO-REMOTA-Z', 'splice', [-46.65, -23.53]));
  inventory.cables.push(cable(5, 'FUSAO-A', [[-46.68, -23.53], middle], 40, 15, 2, 1),
    cable(6, 'FUSAO-Z', [middle, [-46.65, -23.53]], 15, 41, 2, 1));
  inventory.fibers.push(...Array.from({ length: 24 }, (_, i) => fiber(300 + i, 5, i + 1)),
    ...Array.from({ length: 24 }, (_, i) => fiber(400 + i, 6, i + 1)));
  let saved = false;
  await page.route(`**${base}/splice-editor/15`, async route => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON().actions).toEqual([{ op: 'connect',
        source: { kind: 'fiber', fiber_id: 312, remote_pending: true },
        target: { kind: 'fiber', fiber_id: 412, remote_pending: true } }]);
      inventory.ports.push(port(90, 40, 'FO-A-REMOTA', 'out', 'optical', 312), port(91, 15, 'FO-A-LOCAL', 'in', 'optical', 312),
        port(92, 15, 'FO-Z-LOCAL', 'out', 'optical', 412), port(93, 41, 'FO-Z-REMOTA', 'in', 'optical', 412));
      inventory.links.push(link(90, 90, 91, 'fiber', 312), link(91, 92, 93, 'fiber', 412),
        { ...link(92, 91, 92, 'patch'), splice_in_edge_id: 90, splice_out_edge_id: 91 });
      saved = true;
    }
    await route.fulfill({ json: { revision: saved ? '2:1' : '1:0', positions: {} } });
  });
  await open(page, inventory);
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const list = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await list.getByRole('combobox', { name: 'Categoria' }).selectOption('cable');
  await list.getByRole('button', { name: 'Abrir diagrama · FUSAO-A' }).click();
  const dialog = page.getByRole('dialog', { name: /FUSAO-A/ });
  await dialog.getByRole('button', { name: 'Fusões na ponta Z · CEO-TESTE' }).click();
  const editor = page.getByRole('region', { name: 'Editor visual de fusões ópticas' });
  const a = editor.locator('[data-id="c:5"]');
  const first = editor.locator('[data-id="c:1"]');
  await expect.poll(async () => {
    const previous = await first.boundingBox(), next = await a.boundingBox();
    return !!previous && !!next && next.y >= previous.y + previous.height - 2;
  }).toBe(true);
  await expect(a.getByRole('button', { name: /Tubo 2/ })).toHaveAttribute('aria-expanded', 'false');
  await a.getByRole('button', { name: /Tubo 2/ }).click();
  await expect(a.getByRole('button', { name: 'FUSAO-A · FO 13 · Origem' })).toBeVisible();
  const z = editor.locator('[data-id="c:6"]');
  await z.getByRole('button', { name: /Tubo 2/ }).click();
  await a.getByRole('button', { name: 'FUSAO-A · FO 13 · Origem' }).click();
  await z.getByRole('button', { name: 'FUSAO-Z · FO 13 · Destino' }).click();
  await editor.getByRole('button', { name: 'Conectar terminais' }).click();
  await editor.getByLabel('Porta remota da origem · FO 13').selectOption('pending');
  await editor.getByLabel('Porta remota do destino · FO 13').selectOption('pending');
  await editor.getByRole('button', { name: 'Confirmar terminais' }).click();
  expect(saved).toBe(false);
  await editor.getByRole('button', { name: 'Salvar diagrama' }).click();
  await expect(editor.getByText('Diagrama salvo.', { exact: true })).toBeVisible();
  expect(saved).toBe(true);
  await editor.getByRole('group', { name: 'Fusões e ligações' }).locator('summary').click();
  await expect(editor.getByRole('group', { name: 'Fusões e ligações' })).toContainText('FUSAO-A · FO 13 → FUSAO-Z · FO 13');
  await editor.screenshot({ path: testInfo.outputPath('fusao-cabos.png') });
});

test('recupera cabo sem fibras diretamente no editor e salva ligação após renovar a revisão', async ({ page }, testInfo) => {
  const inventory = structuredClone(data);
  inventory.assets.push(asset(40, 'CEO-REMOTA-A', 'splice', [-46.68, -23.53]), asset(41, 'CEO-REMOTA-Z', 'splice', [-46.65, -23.53]));
  inventory.cables.push(cable(7, 'CABO-VAZIO', [middle, [-46.65, -23.53]], 15, 41, 0),
    cable(8, 'CABO-A', [[-46.68, -23.53], middle], 40, 15, 1));
  inventory.fibers.push(fiber(500, 8, 1));
  let revision = '1:0';
  let registered = false;
  await page.route(`**${base}/cables/7/initialize-fibers`, async route => {
    expect(route.request().postDataJSON()).toEqual({ strand_count: 12, tube_count: 2 });
    inventory.cables.find(c => c.id === 7)!.tube_count = 2;
    inventory.fibers.push(...Array.from({ length: 12 }, (_, i) => fiber(600 + i, 7, i + 1)));
    revision = '2:0';
    await route.fulfill({ status: 201, json: { id: 7, strand_count: 12 } });
  });
  await page.route(`**${base}/splice-editor/15`, async route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      expect(body.revision).toBe('2:0');
      expect(body.actions).toEqual([{ op: 'connect', source: { kind: 'fiber', fiber_id: 500, remote_pending: true },
        target: { kind: 'fiber', fiber_id: 600, remote_pending: true } }]);
      inventory.ports.push(port(90, 40, 'FO-A-REMOTA', 'out', 'optical', 500),
        port(91, 15, 'FO-A-LOCAL', 'in', 'optical', 500), port(92, 15, 'FO-Z-LOCAL', 'out', 'optical', 600),
        port(93, 41, 'FO-Z-REMOTA', 'in', 'optical', 600));
      inventory.links.push(link(90, 90, 91, 'fiber', 500), link(91, 92, 93, 'fiber', 600),
        { ...link(92, 91, 92, 'patch'), splice_in_edge_id: 90, splice_out_edge_id: 91 });
      registered = true;
      revision = '3:1';
    }
    await route.fulfill({ json: { revision, positions: {} } });
  });
  await open(page, inventory);
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const list = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await list.getByRole('combobox', { name: 'Categoria' }).selectOption('cable');
  await list.getByRole('button', { name: 'Abrir diagrama · CABO-VAZIO' }).click();
  const dialog = page.getByRole('dialog', { name: /CABO-VAZIO/ });
  await dialog.getByRole('button', { name: 'Fusões na ponta A · CEO-TESTE' }).click();
  const editor = page.getByRole('region', { name: 'Editor visual de fusões ópticas' });
  const node = editor.locator('[data-id="c:7"]');
  await expect(node).toContainText('Cabo sem fibras cadastradas');
  await node.getByRole('button', { name: 'Abrir cabo' }).click();
  const form = dialog.getByRole('form', { name: 'Configurar fibras do cabo' });
  await expect(form).toBeVisible();
  await form.getByLabel('Quantidade de fibras (FO)').fill('12');
  await form.getByLabel('Quantidade de tubos (se conhecida)').fill('2');
  await form.getByRole('button', { name: 'Cadastrar e abrir fibras' }).click();
  await expect(dialog.getByText('Fibras cadastradas: 12 FO.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Tubo 2/ })).toHaveAttribute('aria-expanded', 'true');
  await dialog.screenshot({ path: testInfo.outputPath('cabo-recuperado.png') });
  await dialog.getByRole('button', { name: 'Fechar diagrama do cabo' }).click();
  await expect(node.getByRole('button', { name: /^Tubo 1\b/ })).toBeVisible();
  await editor.locator('[data-id="c:8"]').getByRole('button', { name: 'CABO-A · FO 1 · Origem' }).click();
  await node.getByRole('button', { name: 'CABO-VAZIO · FO 1 · Destino' }).click();
  await editor.getByRole('button', { name: 'Conectar terminais' }).click();
  await editor.getByLabel('Porta remota da origem · FO 1').selectOption('pending');
  await editor.getByLabel('Porta remota do destino · FO 1').selectOption('pending');
  await editor.getByRole('button', { name: 'Confirmar terminais' }).click();
  await editor.getByRole('button', { name: 'Salvar diagrama' }).click();
  await expect(editor.getByText('Diagrama salvo.', { exact: true })).toBeVisible();
  expect(registered).toBe(true);
});

test('registra sangria pelo diagrama e abre a caixa com passagens sem corte', async ({page})=>{
  test.skip(process.env.SOUL_TEST_INVENTORY!=='1','Requer API e banco descartável.');
  await page.routeWebSocket('**/api/v1/noc/stream',socket=>socket.close());
  const tag=Date.now(), code=`SANGRIA-${tag}`, ceo=`CEO-SANGRIA-${tag}`;
  async function post(path:string,body:object){
    const r=await page.request.post(`${base}/${path}`,{data:body});
    expect(r.status(),await r.text()).toBe(201);return (await r.json()).id as number;
  }
  const pole=await post('assets',{kind:'pole',name:'Poste teste',code:`POSTE-SANGRIA-${tag}`,point:middle});
  const boxId=await post('assets',{kind:'splice',name:'CEO teste',code:ceo,mount_id:pole,point:middle});
  const cableId=await post('cables',{code,name:'Cabo de teste',line:[start,middle,box],strand_count:6,tube_count:1});
  await page.goto('/');
  await page.getByRole('button',{name:'Inventário',exact:true}).click();
  const inv=page.getByRole('complementary',{name:'Inventário georreferenciado'});
  await inv.getByRole('combobox',{name:'Categoria'}).selectOption('cable');
  await inv.getByLabel('Filtrar cadastros').fill(code);
  await inv.getByRole('button',{name:`Abrir diagrama · ${code}`}).click();
  const dialog=page.getByRole('dialog',{name:`Diagrama do cabo · ${code}`});
  await dialog.getByRole('button',{name:'Fazer sangria'}).click();
  const form=dialog.getByRole('region',{name:'Sangria do cabo'});
  await form.getByLabel('Caixa intermediária').selectOption(String(boxId));
  await form.getByRole('checkbox',{name:'Abrir FO 2',exact:true}).check();
  await form.getByRole('button',{name:'Gerar prévia da sangria'}).click();
  const preview=form.getByLabel('Prévia da sangria');
  await expect(preview).toContainText('5 FO em passagem contínua, 1 FO abertas (2)');
  if(process.env.SOUL_SANGRIA_SCREENSHOT){
    await preview.scrollIntoViewIfNeeded();await page.screenshot({path:process.env.SOUL_SANGRIA_SCREENSHOT});
  }
  await preview.getByRole('button',{name:'Confirmar sangria'}).click();
  const editor=page.getByRole('region',{name:'Editor visual de fusões ópticas'});
  await expect(editor).toContainText(ceo);
  const data=await (await page.request.get(base)).json();
  const z=data.cables.find((c:any)=>c.code===code+'-Z');
  expect(z.origin_asset_id).toBe(boxId);
  expect(data.cables.find((c:any)=>c.id===cableId).destination_asset_id).toBe(boxId);
  const ports=new Set(data.ports.filter((p:any)=>p.asset_id===boxId).map((p:any)=>p.id));
  expect(data.links.filter((e:any)=>e.continuous&&ports.has(e.upstream_port_id))).toHaveLength(5);
});
