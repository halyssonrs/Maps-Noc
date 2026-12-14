import { expect, test } from '@playwright/test';
import { engineeringTopology } from '../src/engineeringPaths';
import type { Inventory } from '../src/inventory';

function fixture(): Inventory {
  const point = {type:'Point', coordinates:[-46.66,-23.53]};
  const asset = (id: number, code: string, kind: string) => ({ id, code, name:code, kind, mount_id:null, site_id:null, geometry:point });
  const port = (id: number, asset_id: number, label: string, direction: string, kind = 'optical') => ({id,asset_id,label,direction,kind});
  const link = (id: number, upstream_port_id: number, downstream_port_id: number, kind: string, fiber_id: number|null = null) =>
    ({id,upstream_port_id,downstream_port_id,kind,fiber_id});
  const cable = (id: number, code: string) => ({id,code,name:code,route_m:1000,reserve_m:0,pole_ids:[],
    geometry:{type:'LineString',coordinates:[point.coordinates,[-46.67,-23.53]]}});
  return {
    sites:[], customers:[], cable_templates:[], equipment_templates:[], backbone:[], ctos:[],
    assets:[asset(1,'OLT-TESTE','olt'),asset(2,'SPL-TESTE','splitter'),
      asset(3,'CTO-A','cto'),asset(4,'CTO-B','cto'),asset(5,'ONT-A','ont'),asset(6,'ONT-B','ont'),
      asset(7,'CEO-PENDENTE','splice')],
    ports:[port(1,1,'PON-1','out','pon'),port(2,2,'IN','in'),port(3,2,'OUT-1','out'),port(4,2,'OUT-2','out'),
      port(5,3,'IN','in'),port(6,4,'IN','in'),port(7,5,'PON','in'),port(8,6,'PON','in'),port(9,7,'OUT','out'),
      port(10,3,'DROP','out'),port(11,4,'DROP','out')],
    cables:[cable(1,'FEEDER-SIM'),cable(2,'DROP-A'),cable(3,'DROP-B')],
    fibers:[{id:1,cable_id:1,strand:1},{id:2,cable_id:1,strand:2},{id:3,cable_id:1,strand:3,inventory_state:'reserved'},
      {id:4,cable_id:2,strand:1},{id:5,cable_id:3,strand:1}],
    links:[link(1,1,2,'patch'),link(2,2,3,'split'),link(3,2,4,'split'),link(4,3,5,'fiber',1),link(5,4,6,'fiber',2),
      link(6,5,10,'patch'),link(7,6,11,'patch'),link(8,10,7,'fiber',4),link(9,11,8,'fiber',5)],
    services:[{id:41,code:'SVC-A',active:true,customer_id:730,ont_port_id:7},
      {id:42,code:'SVC-A2',active:true,customer_id:730,ont_port_id:7},
      {id:43,code:'SVC-B',active:true,customer_id:731,ont_port_id:8},
      {id:44,code:'SVC-INATIVO',active:false,customer_id:732,ont_port_id:8}],
  } as unknown as Inventory;
}

test('a break is specific to the selected strand, while a cable cut includes both strands', () => {
  const data = fixture();
  const before = structuredClone(data);
  const graph = engineeringTopology(data);
  expect(graph.byRoot.get(1)?.nodes).toHaveLength(10);
  const one = graph.simulate({cableId:1,fiberId:1});
  expect(one.ctos.map(row => row.asset.code)).toEqual(['CTO-A']);
  expect(one.customers).toBe(1);
  expect(one.services).toBe(2);
  expect([...one.affectedCables]).toEqual([1,2]);
  expect(one.unresolved).toBe(false);
  expect(one.affectedNodes.has(8)).toBe(false);

  const all = graph.simulate({cableId:1,fiberId:null});
  expect(all.ctos.map(row => row.asset.code)).toEqual(['CTO-A','CTO-B']);
  expect(all.customers).toBe(2);
  expect(all.services).toBe(3);
  expect(all.validatedFibers).toBe(2);
  expect(all.totalFibers).toBe(3);
  expect(all.unresolved).toBe(true);
  expect(data).toEqual(before);
});

test('drop cut does not interrupt the CTO inlet and ambiguous feeder is not a confirmed path', () => {
  const data = fixture();
  const drop = engineeringTopology(data).simulate({cableId:2,fiberId:null});
  expect(drop.customers).toBe(1);
  expect(drop.ctos).toEqual([]);
  data.links.push({id:20,upstream_port_id:9,downstream_port_id:6,kind:'patch',fiber_id:null,notes:''});
  const graph = engineeringTopology(data);
  expect(graph.byRoot.get(1)?.gaps.some(gap => gap.kind === 'ambiguous' && gap.portId === 6)).toBe(true);
  const uncertain = graph.simulate({cableId:1,fiberId:2});
  expect(uncertain.customers).toBe(0);
  expect(uncertain.ctos).toEqual([]);
  expect(uncertain.unresolved).toBe(true);
  expect(uncertain.uncertainCustomers).toBe(1);
  expect(uncertain.uncertainCtos).toBe(1);
});

test('operator simulates a fiber and inspects traced branches using the engineering panel', async ({page}) => {
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({status:503,json:{}}));
  await page.route('**/api/v1/inventory', route => route.fulfill({json:fixture()}));
  const writes: string[] = [];
  page.on('request', req => { if (req.url().includes('/api/v1/') && !['GET','HEAD'].includes(req.method())) writes.push(req.url()); });
  await page.goto('/');
  await page.getByRole('button',{name:'Engenharia',exact:true}).click();
  await page.getByRole('button',{name:'Simulador e diagrama',exact:true}).click();
  const panel = page.getByRole('region',{name:'Simulador e diagrama de topologia'});
  await panel.getByLabel('Cabo do cenário').selectOption('1');
  await panel.getByLabel('Fibra do cenário').selectOption('1');
  await panel.getByRole('button',{name:'Simular rompimento',exact:true}).click();
  const result = panel.getByRole('region',{name:'Resultado da simulação'});
  await expect(result).toContainText('CTO-A');
  await expect(result).not.toContainText('CTO-B');
  await expect(result).toContainText('1 de 1 fibras selecionadas');
  const diagram = panel.getByRole('region',{name:'Diagrama óptico da PON'});
  await expect(diagram).toContainText('SPL-TESTE · OUT-1');
  await expect(diagram.locator('[data-impacted=true]').filter({hasText:'CTO-A · IN'}).first()).toBeVisible();
  await expect(diagram.locator('[data-impacted=true]').filter({hasText:'CTO-B · IN'})).toHaveCount(0);
  await result.getByRole('button', { name: 'Mostrar simulação no mapa' }).click();
  await expect(page.getByRole('region', { name: 'Simulação no mapa' })).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const map = (window as any).__soulMap;
    if (!map?.getSource('noc-imports')) return [];
    return (await map.getSource('noc-imports').getData()).features
      .filter((f: any) => f.properties.engineering_simulation).map((f: any) => f.properties.name).sort();
  })).toEqual(['SIMULAÇÃO · CTO-A', 'SIMULAÇÃO · DROP-A', 'SIMULAÇÃO · FEEDER-SIM']);
  await panel.getByLabel('Fibra do cenário').selectOption('');
  await expect(page.getByRole('region', { name: 'Simulação no mapa' })).toHaveCount(0);
  await panel.getByRole('button',{name:'Simular rompimento',exact:true}).click();
  await expect(result).toContainText('CTO-B');
  await expect(result.getByRole('status')).toContainText('Impacto inconclusivo');
  await expect(result).not.toContainText('SVC-A');
  expect(writes).toEqual([]);
});

test('fibra em manutenção não é uma rota válida confirmada para simulação', () => {
  const data = fixture();
  data.fibers[0].inventory_state = 'maintenance';
  const result = engineeringTopology(data).simulate({ cableId: 1, fiberId: 1 });
  expect(result.validatedFibers).toBe(0);
  expect(result.customers).toBe(0);
  expect(result.unresolved).toBe(true);
});

test('mobile mantém painel de engenharia e permite voltar da prévia no mapa', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.route('**/api/v1/inventory', route => route.fulfill({json:fixture()}));
  await page.goto('/');
  const header = page.getByRole('button',{name:'Engenharia',exact:true});
  await header.click();
  const panel = page.getByRole('region',{name:'Simulador e diagrama de topologia'});
  await panel.getByLabel('Cabo do cenário').selectOption('1');
  await panel.getByLabel('Fibra do cenário').selectOption('1');
  await panel.getByRole('button',{name:'Simular rompimento',exact:true}).click();
  await panel.getByRole('button',{name:'Mostrar simulação no mapa'}).click();
  await expect(page.getByRole('region',{name:'Simulação no mapa'})).toBeVisible();
  await header.click();
  await expect(panel.getByRole('region',{name:'Resultado da simulação'})).toContainText('CTO-A');
  await page.getByRole('button',{name:'Fechar engenharia'}).click();
  await expect(page.getByRole('region',{name:'Simulação no mapa'})).toHaveCount(0);
});
