import { expect, test } from '@playwright/test';
import { diagramFiberIndex } from '../src/opticalDiagramView';
import { spliceDiagram } from '../src/spliceDiagram';
import type { Inventory } from '../src/inventory';

const center = [-46.64, -23.55];
const location = { type: 'Point', coordinates: center };
const profile = (mode: 'balanced' | 'unbalanced', shares: number[]) => ({ mode, outputs: 2, shares, excess_db: null });
const asset = (id: number, kind: string, code: string, rest = {}) => ({ id, kind, code, name: code, notes: '', geometry: null, ...rest });
const port = (id: number, asset_id: number, direction: 'in' | 'out', label: string, extra = {}) => ({ id, asset_id, direction, label, kind:'optical', ...extra });
const link = (id: number, upstream_port_id: number, downstream_port_id: number, kind: string, fiber_id: number | null = null, more = {}) => ({
  id, upstream_port_id, downstream_port_id, kind, fiber_id, notes: '', ...more,
});
const cable = (id: number, code: string, a: number, z: number) => ({
  id, code, name:code, origin_asset_id:a, destination_asset_id:z, tube_count:1, strand_count:2,
  geometry:{type:'LineString', coordinates:[[center[0] - .002 * id, center[1]], center]},
});

const inventory = {
  sites: [], equipment_templates: [], cable_templates: [], ctos: [], backbone: [], customers: [], services: [],
  assets: [
    asset(1,'olt','OLT DE TESTE'), asset(2,'cto','CTO-FOCO',{geometry:location}),
    asset(3,'splitter','SPLITTER 30/70',{mount_id:2,splitter_profile:profile('unbalanced',[30,70])}),
    asset(4,'splitter','SPLITTER 1:2',{mount_id:2,splitter_profile:profile('balanced',[])}),
    asset(5,'ont','ONU DE TESTE'),
  ],
  ports: [
    port(1,1,'out','PON 1',{kind:'pon'}), port(21,2,'in','Fusão de entrada',{editor_fiber_id:101}),
    port(22,2,'in','Passagem de entrada',{editor_fiber_id:102}),
    port(23,2,'out','Passagem de saída',{editor_fiber_id:202}),
    port(31,3,'in','IN'), port(32,3,'out','OUT-1'), port(33,3,'out','OUT-2'),
    port(41,4,'in','IN'), port(42,4,'out','OUT-1'), port(43,4,'out','OUT-2'),
    port(51,5,'in','RX'), port(52,5,'in','RX 2'),
  ],
  cables:[cable(10,'CABO-TRONCO',1,2),cable(20,'CABO-SAIDA',2,5)],
  fibers:[101,102,201,202].map(id=>({id,cable_id:id<200?10:20,strand:id%100,tube_number:1,position_in_tube:id%100})),
  links:[
    link(1,1,21,'fiber',101),link(2,1,22,'fiber',102),link(3,42,51,'fiber',201),link(4,23,52,'fiber',202),
    link(5,21,31,'patch'),link(6,31,32,'split'),link(7,31,33,'split'),link(8,33,41,'patch'),
    link(9,41,42,'split'),link(10,41,43,'split'),link(11,22,23,'patch',null,{continuous:true}),
  ],
};

test('distingue a outra ponta física de uma terminação distante pendente', () => {
  const snapshot = { ...inventory, ports: inventory.ports.map(row => row.id === 51 ? { ...row, editor_fiber_id:201 } : row) } as unknown as Inventory;
  const box = snapshot.assets.find(row => row.id === 2)!;
  const diagram = spliceDiagram(snapshot, box, { actions:[], positions:{} });
  const trace = diagramFiberIndex(diagram, snapshot).trace(101);
  expect(trace.ends).toContainEqual(expect.objectContaining({ key:'f:201', direction:'downstream', next:undefined, pendingAt:'ONU DE TESTE' }));
  expect(trace.ends).toContainEqual(expect.objectContaining({ key:'f:101', direction:'upstream', next:'OLT DE TESTE · PON 1' }));
  expect(trace.gaps.has('f:201')).toBe(true);
  const downstream = diagramFiberIndex(diagram, snapshot).trace(201);
  expect(downstream.branches.map(branch => branch.id).sort()).toEqual([7,9]);
  expect(downstream.gaps.has('p:43')).toBe(false);
});

test('inspeciona a cascata e os pontos sem continuidade, sem editar a CTO', async ({ page }, testInfo) => {
  let writes = 0;
  page.on('request', request => { if (request.url().includes('/api/v1/inventory') && request.method() !== 'GET') writes++; });
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/inventory/splice-editor/2', route => route.fulfill({ json: { revision:'teste', positions:{} } }));
  await page.routeWebSocket('**/api/v1/noc/stream',socket=>socket.close());
  await page.setViewportSize({width:1440,height:1720});
  await page.goto('/');
  await page.getByRole('switch',{name:'Agrupar marcadores'}).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy','false');
  await page.evaluate(coords => (window as any).__soulMap.jumpTo({center:coords,zoom:17}),center);
  await expect.poll(() => page.evaluate(coords => {
    const map = (window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(coords)).some((feature: any)=>feature.properties.name==='CTO-FOCO');
  },center)).toBe(true);
  await map.locator('canvas').click();
  const sheet = page.getByRole('region',{name:'Esquema técnico de conexões'});
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('Destacar caminho da fibra').selectOption('101');
  const summary = sheet.locator('.local-fiber-summary');
  await expect(summary).toContainText('CABO-TRONCO · Tubo 1 · FO 1');
  await expect(summary).toContainText('Cor da fibra: #4a91ff');
  const splitters = summary.getByRole('list',{name:'Divisões ópticas no caminho'});
  await expect(splitters).toContainText('Desbalanceado: SPLITTER 30/70');
  await expect(splitters).toContainText('Balanceado: SPLITTER 1:2');
  await expect(summary).toContainText('SPLITTER 1:2 · OUT-2 · Caminho documentado termina aqui.');
  await expect(summary).toContainText('SPLITTER 30/70 · OUT-1 · 30% · Caminho documentado termina aqui.');
  await expect(summary).toContainText('Outra ponta documentada: ONU DE TESTE · RX');
  await expect(sheet.locator('path[data-edge="edge:8"][data-highlight="true"]')).toHaveCount(1);
  await expect(sheet.locator('path[data-edge="edge:11"][data-muted="true"]')).toHaveCount(1);
  await expect(sheet.locator('[data-component="a:4"] [data-terminal="OUT-2"][data-route-gap="true"]')).toHaveCount(1);
  await page.screenshot({path:testInfo.outputPath('cto-depois.png')});
  await page.getByRole('button',{name:'Editar fusões',exact:true}).click();
  const view = page.getByRole('region',{name:'Editor visual de fusões ópticas'});
  await expect(view.getByLabel('Destacar caminho da fibra')).toHaveValue('101');
  await view.getByRole('button',{name:'Destacar CABO-TRONCO · Tubo 1 · FO 2',exact:true}).click();
  await expect(view.getByLabel('Destacar caminho da fibra')).toHaveValue('102');
  await expect(view.getByRole('button',{name:'Salvar diagrama'})).toBeDisabled();
  expect(writes).toBe(0);
});
