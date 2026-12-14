import { expect, test, type Page } from '@playwright/test';
import { popSchematic } from '../src/popSchematic';
import type { Inventory } from '../src/inventory';

const popPoint = [-46.64, -23.55], splicePoint = [-46.63, -23.55], farPoint = [-46.62, -23.55];
const point = (coordinates: number[]) => ({ type: 'Point', coordinates });
const record = { name: '', notes: '', site_id: 1, geometry: point(popPoint) };
const asset = { ...record, mount_id: null, slot: null, vendor: null, model: null };
const port = (id: number, asset_id: number, label: string, direction: 'in' | 'out', kind = 'optical', editor_fiber_id?: number) => ({
  id, asset_id, label, kind, direction, editor_fiber_id, notes: id === 3 ? 'Enlace fictício' : '',
});
const cable = (id: number, code: string, origin_asset_id: number, destination_asset_id: number) => ({
  ...record, id, code, template_id: null, tube_count: 1, origin_asset_id, destination_asset_id,
  geometry: { type: 'LineString', coordinates: [popPoint, splicePoint] },
});
const link = (id: number, upstream_port_id: number, downstream_port_id: number, fiber_id: number | null, notes = '', more = {}) => ({
  id, upstream_port_id, downstream_port_id, fiber_id, kind: fiber_id === null ? 'patch' : 'fiber', notes, ...more,
});
const inventory = {
  sites: [{ ...record, id: 1, code: 'POP-FICTICIO', name: 'Estação fictícia' }],
  assets: [
    { ...asset, id: 2, code: 'OLT-FICTICIA', kind: 'olt' },
    { ...asset, id: 3, code: 'DIO-FICTICIO', kind: 'dio' },
    { ...asset, id: 4, code: 'CEO-FICTICIA', name: 'Caixa fictícia', kind: 'splice', mount_id: 5, geometry: point(splicePoint) },
    { ...asset, id: 5, code: 'POSTE-FICTICIO', kind: 'pole', geometry: point(splicePoint) },
    { ...asset, id: 6, code: 'ONU-FICTICIA', kind: 'ont', geometry: point(farPoint) },
  ],
  ports: [
    port(1, 2, 'PON 1', 'out', 'pon'), port(2, 3, 'Frente 01', 'in'), port(3, 3, 'Traseira 01', 'out'),
    port(4, 4, 'Editor A', 'in', 'optical', 101), port(5, 4, 'Editor Z', 'out', 'optical', 201),
    port(6, 6, 'Entrada', 'in'), port(7, 3, 'Porta livre', 'out'),
    port(8, 2, 'Uplink SFP1', 'out'), port(9, 2, 'Uplink RJ45', 'out', 'ethernet'),
    port(10, 3, 'Frente 02', 'in'),
  ],
  cables: [cable(10, 'CABO-TRONCO', 3, 4), cable(20, 'CABO-DERIVACAO', 4, 6)],
  fibers: [101, 102, 201, 202].map(id => ({ id, cable_id: id < 200 ? 10 : 20, strand: id % 100, tube_number: 1, position_in_tube: id % 100 })),
  links: [
    link(11, 1, 2, null, 'Jumper fictício A'),
    link(12, 3, 4, 101), link(13, 5, 6, 201),
    link(14, 4, 5, null, 'Fusão registrada', { splice_in_edge_id: 12, splice_out_edge_id: 13 }),
  ],
  customers: [], services: [], ctos: [], equipment_templates: [{
    id: 20, name: 'Cordão OS2 fictício', kind: 'patch_cord',
    ports: [{ label: 'A', kind: 'optical', direction: 'in' }, { label: 'Z', kind: 'optical', direction: 'out' }],
  }], cable_templates: [], backbone: [],
};

async function openMapItem(page: Page, coordinates: number[], code: string) {
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/inventory/splice-editor/4', route => route.fulfill({ json: { revision: 'fake', positions: {} } }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('switch', { name: 'Postes', exact: true }).uncheck();
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(coords => (window as any).__soulMap.jumpTo({ center: coords, zoom: 17 }), coordinates);
  await expect.poll(() => page.evaluate(({ coords, code }) => {
    const map = (window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(coords)).some((feature: any) => feature.properties.name === code);
  }, { coords: coordinates, code })).toBe(true);
  await map.locator('canvas').click();
  return page.getByRole('region', { name: 'Esquema técnico de conexões' });
}

test('POP representa somente terminações e jumpers registrados, sem inventar passagem interna no DIO', async ({ page }, testInfo) => {
  const sheet = await openMapItem(page, popPoint, 'POP-FICTICIO');
  await page.getByRole('button', { name: 'Esquema óptico', exact: true }).click();
  await expect(sheet.getByRole('img', { name: 'Diagrama de fibras e portas do POP POP-FICTICIO' })).toBeVisible();
  await expect(sheet.locator('[data-component="a:3"]')).toContainText('DIO-FICTICIO');
  await expect(sheet.locator('[data-component="c:10:A"]')).toContainText('Ponta A');
  await expect(sheet.locator('[data-component="c:10:Z"]')).toHaveCount(0);
  await expect(sheet.locator('path[data-edge]')).toHaveCount(2);
  await expect(sheet.locator('[data-terminal="Traseira · Porta livre"]')).toHaveAttribute('data-status', 'Livre');
  await expect(sheet.locator('path[data-wire="pon"]')).toHaveCount(1);
  await sheet.getByRole('combobox', { name: 'Realçar ligação' }).selectOption('edge:11');
  await expect(sheet).toContainText('Jumper fictício A');
  await expect(sheet.locator('[data-active-port="true"]')).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('optical-pop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sheet.getByRole('combobox', { name: 'Realçar ligação' })).toBeVisible();
});

test('caixa de emenda abre com as duas fibras e a fusão, sem ligar fibras livres', async ({ page }, testInfo) => {
  const sheet = await openMapItem(page, splicePoint, 'CEO-FICTICIA');
  await expect(sheet).toContainText('POSTE-FICTICIO');
  await expect(sheet.locator('[data-wire="fusion"][data-edge]')).toHaveCount(1);
  await expect(sheet.locator('path[data-edge]')).toHaveCount(1);
  await expect(sheet.locator('[data-terminal="FO 2"][data-status="Livre"]')).toHaveCount(2);
  await sheet.getByRole('combobox', { name: 'Realçar ligação' }).selectOption('edge:14');
  await expect(sheet).toContainText('Fusão registrada');
  await page.screenshot({ path: testInfo.outputPath('optical-splice.png') });
});

test('mantém A e Z da mesma fibra como terminais separados quando as duas pontas ficam no POP', () => {
  const local = { ...inventory, ports: [...inventory.ports, port(99, 2, 'Entrada óptica', 'in')],
    cables: [cable(10, 'CABO-INTERNO', 3, 2)], links: [link(12, 3, 99, 101)] };
  const diagram = popSchematic(local as unknown as Inventory, 1);
  expect(diagram.edges.map(edge => [edge.sourceHandle, edge.targetHandle])).toEqual([
    ['p:3:source', 'f:101-A:target'], ['f:101-Z:source', 'p:99:target'],
  ]);
  expect(diagram.handles.get('f:101-A:target')?.nodeId).toBe('c:10:A');
  expect(diagram.handles.get('f:101-Z:source')?.nodeId).toBe('c:10:Z');
});

test('inspeciona PON, realça o DIO e registra cordão de uplink no formulário existente', async ({ page }, testInfo) => {
  const sheet = await openMapItem(page, popPoint, 'POP-FICTICIO');
  await page.getByRole('button', { name: 'Esquema óptico', exact: true }).click();
  const panel = sheet.getByRole('region', { name: 'Painel da OLT' });
  await expect(panel).toContainText('Painel esquemático');
  await panel.getByRole('button', { name: /PON 1/ }).click();
  await expect(panel).toContainText('DIO-FICTICIO · Frente 01');
  await panel.getByRole('button', { name: 'Realçar no esquema' }).click();
  await expect(sheet.locator('[data-active-port="true"]')).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('olt-pon.png') });
  await panel.getByRole('button', { name: /Uplink RJ45/ }).click();
  await expect(panel.getByRole('button', { name: 'Conectar ao DIO/ODF' })).toHaveCount(0);
  await panel.getByRole('button', { name: /Uplink SFP1/ }).click();
  await panel.getByRole('button', { name: 'Conectar ao DIO/ODF' }).click();
  await expect(page.locator('select[name=upstream_port_id]')).toHaveValue('8');
  await page.locator('select[name=downstream_port_id]').selectOption('10');
  await page.getByLabel('Modelo do cordão').selectOption('20');
  let sent: unknown;
  await page.route('**/api/v1/inventory/links', async route => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: 15 } });
  });
  await page.getByRole('button', { name: 'Registrar conexão' }).click();
  await expect.poll(() => sent).toMatchObject({
    kind: 'patch', upstream_port_id: 8, downstream_port_id: 10, cord_template_id: 20, fiber_id: null,
  });
});
