import { expect, test } from '@playwright/test';
import { documentedFiberPath, organizeOpticalNodes } from '../src/opticalDiagramView';
import type { BoxNode } from '../src/spliceDiagram';

test('rastreia continuidade salva em cada sentido sem incluir ramais irmãos ou rascunhos', () => {
  const edge = (id: string, a: string, z: string, pending = false) => ({
    id, sourceHandle: a + ':source', targetHandle: z + ':target', data: { pending },
  });
  const edges = [
    edge('edge:1', 'f:1', 'p:100'),
    edge('edge:2', 'p:101', 'f:2'),
    edge('edge:3', 'p:102', 'f:3'),
    edge('draft:0', 'f:2', 'f:4', true),
    edge('edge:5', 'f:5', 'f:6', true),
  ];
  const splits = [{ from: 'p:100', to: 'p:101' }, { from: 'p:100', to: 'p:102' }];
  expect([...documentedFiberPath(edges, splits, 2).selected]).toEqual(['edge:2', 'edge:1']);
  expect([...documentedFiberPath(edges, splits, 1).selected]).toEqual(['edge:1', 'edge:2', 'edge:3']);
  expect(documentedFiberPath(edges, splits, 5).selected.size).toBe(0);
  expect(documentedFiberPath(edges, splits, 900).selected.size).toBe(0);
});

test('organização mantém a origem intacta e separa cabos e componentes', () => {
  const node = (id: string, category: BoxNode['data']['category'], cableSides?: BoxNode['data']['cableSides']): BoxNode => ({
    id, type: 'optical', position: { x: 900, y: 200 }, data: { label: id, category, cableSides, groups: [], detail: '' },
  });
  const nodes = [node('box', 'box'), node('a:2', 'component'), node('c:5', 'cable', ['source']),
    node('c:6', 'cable', ['target']), node('c:7', 'cable', ['target'])];
  const preview = organizeOpticalNodes(nodes, { 'c:6': 240 });
  expect(nodes.every(item => item.position.x === 900 && item.position.y === 200)).toBe(true);
  expect(Object.values(preview).every(point => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
  expect(preview['c:5'].x).toBeLessThan(preview.box.x);
  expect(preview.box.x).toBeLessThan(preview['a:2'].x);
  expect(preview['a:2'].x).toBeLessThan(preview['c:6'].x);
  expect(preview['c:7'].y - preview['c:6'].y).toBeGreaterThan(240);
});

test('prévia não grava posição; o rascunho só grava ao salvar, e anima só fios documentados', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const point = [-46.66, -23.53];
  const geometry = { type: 'Point', coordinates: point };
  const asset = (id: number, kind: string, code: string) => ({ id, kind, code, name: code, geometry: id === 2 ? geometry : null });
  const port = (id: number, asset_id: number, direction: string, kind = 'optical') => ({ id, asset_id, direction, kind, label: 'P-' + id });
  const cable = (id: number, origin_asset_id: number, destination_asset_id: number) => ({ id, code: 'CABO-' + id, name: 'Cabo fictício', origin_asset_id,
    destination_asset_id, strand_count: 1, tube_count: 1, geometry: { type: 'LineString',
      coordinates: [[point[0] + (id === 10 ? -.008 : .008), point[1]], point] } });
  const link = (id: number, upstream_port_id: number, downstream_port_id: number, fiber_id: number | null) =>
    ({ id, upstream_port_id, downstream_port_id, kind: fiber_id ? 'fiber' : 'patch', fiber_id, notes: '' });
  const inventory = { sites: [], assets: [asset(1, 'olt', 'OLT-LAB'), asset(2, 'cto', 'CTO-LAB'), asset(3, 'ont', 'ONU-LAB')],
    ports: [port(1, 1, 'out', 'pon'), port(2, 2, 'in'), port(3, 2, 'out'), port(4, 3, 'in')],
    cables: [cable(10, 1, 2), cable(11, 2, 3)], fibers: [{ id: 101, cable_id: 10, strand: 1 }, { id: 102, cable_id: 11, strand: 1 }],
    links: [link(1, 1, 2, 101), link(2, 2, 3, null), link(3, 3, 4, 102)], customers: [], backbone: [], services: [], ctos: [],
    equipment_templates: [], cable_templates: [] };
  const layout = { revision: '1:1', positions: { box: { x: 999, y: 55 } } };
  const writes: unknown[] = [];
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/inventory/splice-editor/2', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: layout });
    const body = route.request().postDataJSON();
    writes.push(body);
    return route.fulfill({ json: { revision: '2:1', positions: body.positions } });
  });
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({ status: 503, json: {} }));
  await page.route('**/api/v1/netbox/periodic', route => route.fulfill({ status: 503, json: {} }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 17 }), point);
  await expect.poll(() => page.evaluate(point => {
    const map = (window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(point)).some((f: any) => f.properties.name === 'CTO-LAB');
  }, point)).toBe(true);
  await map.locator('canvas').click();
  const editor = page.getByRole('region', { name: 'Editor visual de fusões ópticas' });
  await editor.getByRole('button', { name: 'Editar fusões', exact: true }).click();
  await editor.getByRole('button', { name: 'Prévia de organização' }).click();
  const preview = editor.getByRole('region', { name: 'Prévia de organização' });
  await expect(preview).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Salvar diagrama' })).toBeDisabled();
  expect(writes).toHaveLength(0);
  await preview.getByRole('button', { name: 'Cancelar prévia' }).click();
  await expect(preview).toHaveCount(0);
  await editor.getByRole('button', { name: 'Prévia de organização' }).click();
  await preview.getByRole('button', { name: 'Aplicar ao rascunho' }).click();
  expect(writes).toHaveLength(0);
  await editor.getByRole('button', { name: 'Desfazer' }).click();
  await expect(editor.getByRole('button', { name: 'Salvar diagrama' })).toBeDisabled();
  await editor.getByRole('button', { name: 'Refazer' }).click();
  await editor.getByRole('checkbox', { name: 'Mostrar minimapa' }).uncheck();
  await expect(editor.locator('.react-flow__minimap')).toHaveCount(0);
  await editor.getByRole('checkbox', { name: 'Mostrar minimapa' }).check();
  await expect(editor.locator('.react-flow__minimap')).toBeVisible();
  await expect(editor.locator('.react-flow__minimap-node')).toHaveCount(3);
  await editor.getByLabel('Destacar caminho da fibra').selectOption('101');
  await editor.getByRole('checkbox', { name: 'Animar continuidade cadastrada' }).check();
  const path = editor.locator('.optical-path-pulse .react-flow__edge-path');
  await expect(path).toHaveCount(3);
  await expect(path.first()).toHaveCSS('animation-name', 'none');
  if (process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({ path: process.env.SOUL_VISUAL_SCREENSHOTS + '/diagrama-optico.png' });
  await editor.getByRole('button', { name: 'Salvar diagrama' }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ revision: '1:1', actions: [], positions: {
    box: expect.objectContaining({ x: 350 }), 'c:10': expect.objectContaining({ x: 24 }), 'c:11': expect.objectContaining({ x: 1002 }),
  } });
});
