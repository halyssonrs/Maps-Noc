import { expect, test } from '@playwright/test';
import { propagateOptical } from '../src/opticalPropagation';
import type { Inventory } from '../src/inventory';

const point = [-46.67, -23.53];
const asset = (id: number, code: string, kind: string, mount_id: number | null = null, splitter_profile?: object) =>
  ({ id, code, name: code, kind, mount_id, site_id: null, geometry: { type: 'Point', coordinates: point }, splitter_profile });
const port = (id: number, asset_id: number, label: string, direction: string, extra = {}) =>
  ({ id, asset_id, label, direction, kind: 'optical', technology: 'gpon', ...extra });
const cable = (id: number, code: string, origin_asset_id: number, destination_asset_id: number, route_m: number, reserve_m = 0) =>
  ({ id, code, name: code, origin_asset_id, destination_asset_id, geometry: { type: 'LineString', coordinates: [point, [-46.66, -23.53]] },
    measured_m: route_m, route_m, reserve_m, pole_ids: [], tube_count: 1, template_id: 1 });
const link = (id: number, upstream_port_id: number, downstream_port_id: number, kind: string, fiber_id: number | null = null, extra = {}) =>
  ({ id, upstream_port_id, downstream_port_id, kind, fiber_id, ...extra });
function inventory() {
  return {
    sites: [], customers: [], ctos: [], backbone: [], services: [], equipment_templates: [],
    cable_templates: [{ id: 1, color_standard: 'tia598', fibers_per_tube: 2, attenuation_db_km: { '1490': .25 } }],
    assets: [asset(1,'OLT-PILOTO','olt'),asset(2,'DIO-PILOTO','dio'),asset(3,'CEO-A','splice'),
      asset(4,'SPL-A','splitter',3,{mode:'unbalanced',outputs:2,shares:[10,90],excess_db:.5,insertion_db:[10.8,.8]}),
      asset(5,'CEO-B','splice'),asset(6,'SPL-B','splitter',5,{mode:'unbalanced',outputs:2,shares:[20,80],excess_db:.5}),
      asset(7,'CTO-PILOTO-1','cto'),asset(8,'CTO-PILOTO-2','cto'),asset(9,'CEO-PASSAGEM','splice')],
    ports: [port(1,1,'PON-1','out',{kind:'pon',tx_power_dbm:5,module_profile_code:'GPON-CPLUS'}),
      port(2,2,'FRONT-1','in'),port(3,2,'REAR-1','out'),port(4,4,'IN','in'),
      port(5,4,'OUT-1','out'),port(6,4,'OUT-2','out'),port(7,6,'IN','in'),
      port(8,6,'OUT-1','out'),port(9,6,'OUT-2','out'),port(10,7,'IN','in'),port(11,8,'IN','in'),
      port(12,9,'FO-IN','in'),port(13,9,'FO-OUT','out')],
    cables: [cable(1,'ALIMENTADOR-PILOTO',2,3,1000,200),cable(2,'PASSAGEM-PILOTO',3,9,1000),
      cable(3,'RAMAL-CTO-1',3,7,200),cable(4,'RAMAL-CTO-2',5,8,200),cable(5,'SEGUNDO-TRECHO',9,5,1000)],
    fibers: [1,2,3,4,5].map(id => ({id,cable_id:id,strand:1,inventory_state:'free'})).concat([{id:99,cable_id:1,strand:2,inventory_state:'free'}]),
    links: [link(1,1,2,'patch',null,{cord_template_id:1}),link(2,2,3,'patch'),
      link(3,3,4,'fiber',1),link(4,4,5,'split'),link(5,4,6,'split'),
      link(6,6,12,'fiber',2),link(7,12,13,'patch',null,{continuous:true}),link(8,13,7,'fiber',5),
      link(9,5,10,'fiber',3),link(10,7,8,'split'),link(11,7,9,'split'),link(12,8,11,'fiber',4)],
  } as unknown as Inventory;
}

test('propagates power through DIO, 90/10 and 80/20 branches, measured insertion and sangria', () => {
  const data = inventory(), graph = propagateOptical(data);
  expect(graph.fiberLevels.get(1)?.input.dbm).toBeCloseTo(4.4);
  expect(graph.fiberLevels.get(1)?.output.dbm).toBeCloseTo(4.1);
  expect(graph.levels.get(5)?.dbm).toBeCloseTo(-6.7);
  expect(graph.levels.get(6)?.dbm).toBeCloseTo(3.3);
  expect(graph.levels.get(12)?.dbm).toBeCloseTo(3.05);
  expect(graph.levels.get(13)?.dbm).toBeCloseTo(3.05);
  expect(graph.levels.get(7)?.dbm).toBeCloseTo(2.8);
  expect(graph.levels.get(10)?.dbm).toBeCloseTo(-6.75);
  expect(graph.levels.get(11)?.dbm).toBeCloseTo(2.8 - 10 * Math.log10(5) - .5 - .05);
  expect(graph.levels.get(9)?.dbm).toBeCloseTo(2.8 - 10 * Math.log10(1.25) - .5);
  expect(graph.fiberLevels.get(99)).toBeUndefined();
  expect(graph.levels.get(11)?.distanceM).toBe(3400);
  expect(graph.levels.get(11)?.usesDefaults).toBe(true);
});

test('missing TX leaves loss, never invents power; unknown split, other wavelengths and duplicate entries block propagation', () => {
  let data = inventory();
  data.ports[0].tx_power_dbm = null;
  let graph = propagateOptical(data);
  expect(graph.levels.get(11)?.dbm).toBeNull();
  expect(graph.levels.get(11)?.lossDb).toBeGreaterThan(0);
  data = inventory();
  data.assets.find(a => a.id === 4)!.splitter_profile = null;
  graph = propagateOptical(data);
  expect(graph.levels.get(10)).toBeUndefined();
  expect(graph.levels.get(11)).toBeUndefined();
  data = inventory(); data.ports[0].module_profile_code = 'XGS-N2';
  expect(propagateOptical(data).fiberLevels.size).toBe(0);
  data = inventory();
  data.links.push({ ...data.links[0], id: 99, upstream_port_id: 9 });
  expect(propagateOptical(data).levels.get(10)).toBeUndefined();
  data = inventory(); data.fibers[0].inventory_state = 'maintenance';
  expect(propagateOptical(data).fiberLevels.size).toBe(0);
});

test('shows estimates for the selected fiber and all splitter ports in the real map interface', async ({ page }) => {
  const data = inventory();
  // Separate the geographic coordinates of the enclosures for the UI.
  data.assets[6].geometry!.coordinates = [-46.66,-23.53];
  data.assets[7].geometry!.coordinates = [-46.65,-23.53];
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({status:503,json:{}}));
  await page.route('**/api/v1/inventory', route => route.fulfill({json:data}));
  await page.route('**/api/v1/inventory/splice-editor/7', route => route.fulfill({json:{revision:'test',positions:{}}}));
  await page.goto('/');
  await page.getByRole('button', {name:'Inventário',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Inventário georreferenciado'});
  await panel.getByRole('combobox',{name:'Categoria'}).selectOption('cable');
  await panel.getByRole('button',{name:'Abrir diagrama · RAMAL-CTO-1'}).click();
  const diagram = page.getByRole('dialog',{name:/RAMAL-CTO-1/});
  await diagram.getByRole('button',{name:/^Fibra 1/}).click();
  const power = diagram.getByRole('region',{name:'Potência estimada da fibra'});
  await expect(power).toContainText('-6,70 dBm');
  await expect(power).toContainText('-6,75 dBm');
  await expect(power).toContainText('0,05 dB');
  if (process.env.SOUL_POWER_SCREENSHOT) await page.screenshot({path:process.env.SOUL_POWER_SCREENSHOT});
  await diagram.getByRole('button',{name:'Fechar diagrama do cabo'}).click();
  // Approach the CTO via the same map entry point as the operator.
  await page.getByRole('switch',{name:'Agrupar marcadores'}).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy','false');
  const position = await page.evaluate(p => {
    const map = (window as any).__soulMap;
    map.jumpTo({center:p,zoom:17}); const pixel = map.project(p); return {x:pixel.x,y:pixel.y};
  }, data.assets[6].geometry!.coordinates);
  await expect.poll(() => page.evaluate(({x,y}) => (window as any).__soulMap.queryRenderedFeatures([x,y])
    .some((f:any) => f.properties.name === 'CTO-PILOTO-1'),position)).toBe(true);
  await map.locator('canvas').click({position});
  const box = page.getByRole('region',{name:'Potência estimada da caixa'});
  await expect(box).toContainText('CTO-PILOTO-1 · IN');
  await expect(box).toContainText('-6,75 dBm');
});

test('PON details list the estimated inputs of every reached CTO and update after TX edit', async ({ page }) => {
  const data = inventory();
  Object.assign(data.ports[0], {media:'smf', connector:null, tx_class:null, rx_power_dbm:null, min_rx_dbm:null,
    max_loss_db:null,zabbix_item_key:null,zabbix_metric_role:null,zabbix_max_age_seconds:300,revision:1,notes:''});
  const detail = () => ({port:data.ports[0],asset:data.assets[0],site:null,service:null,zabbix:null,history:[],module_profiles:[]});
  await page.routeWebSocket('**/api/v1/noc/stream',socket=>socket.close());
  await page.route('**/api/v1/monitoring/status',route=>route.fulfill({status:503,json:{}}));
  await page.route('**/api/v1/inventory',route=>route.fulfill({json:data}));
  await page.route('**/api/v1/ports/1/detail',route=>route.fulfill({json:detail()}));
  await page.route('**/api/v1/ports/1/optical',route=>{
    const update=route.request().postDataJSON();
    expect(update.tx_power_dbm).toBe(6);
    Object.assign(data.ports[0],update,{revision:2});
    return route.fulfill({json:detail()});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Inventário',exact:true}).click();
  const panel=page.getByRole('complementary',{name:'Inventário georreferenciado'});
  await panel.getByRole('combobox',{name:'Categoria'}).selectOption('olt');
  await panel.getByText('Ficha de equipamento',{exact:true}).click();
  await panel.getByRole('button',{name:'Detalhes',exact:true}).click();
  const port=page.getByRole('complementary',{name:'Informações da porta'});
  const overview=port.getByRole('region',{name:'CTOs alimentadas pela PON'});
  await expect(overview).toContainText('2 CTOs');
  await expect(overview.getByRole('row',{name:/CTO-PILOTO-1/})).toContainText('-6,75 dBm');
  await expect(overview.getByRole('row',{name:/CTO-PILOTO-2/})).toContainText('-4,74 dBm');
  if (process.env.SOUL_PON_SCREENSHOT) await port.screenshot({path:process.env.SOUL_PON_SCREENSHOT});
  await port.getByLabel('TX (dBm)',{exact:true}).fill('6');
  await port.getByRole('button',{name:'Salvar',exact:true}).click();
  await expect(overview.getByRole('row',{name:/CTO-PILOTO-1/})).toContainText('-5,75 dBm');
  await expect(overview.getByRole('row',{name:/CTO-PILOTO-2/})).toContainText('-3,74 dBm');
});

test('compares the same ONU endpoint, distinguishes stale, simulator and mismatched PON', async ({ page }) => {
  const data = inventory();
  data.assets.push(asset(97, 'ONT-PILOTO', 'ont') as Inventory['assets'][number]);
  const onuPort = port(97, 97, 'PON-IN', 'in', {media:'smf', connector:null, tx_class:null,
    tx_power_dbm:null, rx_power_dbm:null, min_rx_dbm:-26, max_loss_db:null, zabbix_item_key:'rx.ficticio',
    zabbix_metric_role:'rx_power', zabbix_max_age_seconds:300, revision:1, notes:''}) as Inventory['ports'][number];
  data.ports.push(onuPort);
  // CTO input is not the ONU endpoint: 2 km of additional drop follows.
  data.links.push(link(98, 10, 98, 'patch') as Inventory['links'][number],
    link(97, 98, 97, 'fiber', 97) as Inventory['links'][number]);
  data.ports.push(port(98, 7, 'DROP', 'out') as Inventory['ports'][number]);
  data.cables.push(cable(97,'DROP-PILOTO',7,97,2000) as unknown as Inventory['cables'][number]);
  data.fibers.push({id:97,cable_id:97,strand:1,inventory_state:'free'} as unknown as Inventory['fibers'][number]);
  const now = Math.floor(Date.now() / 1000);
  let sample = {quality:'fresh',mode:'live',origin:'onu',pon_port_id:null as number|null,
    dbm:-27,sample_at:now-15,expires_at:now+120,host:'ONT-PILOTO',item_key:'rx.ficticio'};
  const detail = () => ({port:onuPort,asset:data.assets.at(-1),site:null,service:null,zabbix:null,history:[],onu_rx:sample});
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({status:503,json:{}}));
  await page.route('**/api/v1/inventory', route => route.fulfill({json:data}));
  await page.route('**/api/v1/ports/97/detail',route=>route.fulfill({json:detail()}));
  await page.route('**/api/v1/monitoring/preventive?**', route => {
    const search = new URL(route.request().url()).searchParams;
    expect(search.get('port')).toBe('97');
    const old = search.get('days') === '14';
    return route.fulfill({ json: {
      mode: 'live', fresh: !old, days: Number(search.get('days')), expires_at: now+60,
      series: [{ port_id:97, metric:'rx', sample_at:now-3615, value:-22 },
               { port_id:97, metric:'rx', sample_at:now-15, value:-27 }],
      onus: [{ asset_id:97, port_id:97, code:'ONT-PILOTO', pon_port_id:1, recurrent:!old, latest_rx:-27 }],
      states: [{ port_id:97, code:'ONT-PILOTO', observations:8, drops:2,recoveries:2, latest_state:1 }],
      pon_power: [], truncated: false, geojson: {type:'FeatureCollection',features:[]},
    }});
  });

  await page.goto('/');
  await page.getByRole('button',{name:'Inventário',exact:true}).click();
  const panel=page.getByRole('complementary',{name:'Inventário georreferenciado'});
  await panel.getByRole('combobox',{name:'Categoria'}).selectOption('ont');
  await panel.getByText('Ficha de equipamento',{exact:true}).click();
  await panel.getByRole('button',{name:'Detalhes',exact:true}).click();
  const compare=page.getByRole('region',{name:'Comparação RX da ONU'});
  await expect(compare).toContainText('-7,55 dBm');
  await expect(compare).toContainText('-19,45 dB');
  await expect(compare.getByRole('status')).toHaveCount(2);
  await page.getByRole('button',{name:'Ver histórico preventivo'}).click();
  const history = page.getByRole('region',{name:'Histórico preventivo'});
  await expect(history.getByRole('img',{name:'Histórico RX da ONU em dBm'})).toBeVisible();
  await expect(history).toContainText('Indício de intermitência');
  await expect(history).toContainText('-19,45 dB');
  await expect(history.getByRole('status')).toContainText('Degradação recorrente');
  await history.getByLabel('Período').selectOption('14');
  await expect(history).toContainText('Os dados abaixo são apenas históricos');
  await expect(history.getByRole('status')).toHaveCount(0);

  sample = {...sample, quality:'stale'};
  await compare.getByRole('button',{name:'Atualizar leitura RX'}).click();
  await expect(compare).toContainText('Leitura desatualizada');
  await expect(compare).not.toContainText('-19,45 dB');
  await expect(compare.getByRole('status')).toHaveCount(0);
  sample = {...sample,quality:'fresh',mode:'demo'};
  await compare.getByRole('button',{name:'Atualizar leitura RX'}).click();
  await expect(compare).toContainText('RX simulado');
  await expect(compare.getByRole('status')).toHaveCount(0);
  sample = {...sample,mode:'live',origin:'olt',pon_port_id:182};
  await compare.getByRole('button',{name:'Atualizar leitura RX'}).click();
  await expect(compare).toContainText('A PON da leitura não corresponde');
  await expect(compare).not.toContainText('-19,45 dB');
});

test('records the exact loss components and missing parameters along the selected branch', async () => {
  const { opticalPathLosses } = await import('../src/RouteOpticalPower');
  const data = inventory();
  Object.assign(data.links[1], { splice_in_edge_id: 999 });
  const graph = propagateOptical(data);
  const components = opticalPathLosses(graph, 11);
  expect(components.map(row=>row.component)).toEqual(['connector','fusion','fiber','splitter','fiber','passage','fiber','splitter','fiber']);
  expect(components.reduce((sum,part)=>sum+part.db,0)).toBeCloseTo(graph.levels.get(11)!.lossDb);
  expect(components.filter(row => row.component === 'splitter').map(row=>Boolean(row.pending?.length))).toEqual([false,true]);
  expect(components.at(-2)?.pending?.join(' ')).toMatch(/inserção.*não cadastrada/);
  data.assets.find(a=>a.id===6)!.splitter_profile = null;
  const incomplete = propagateOptical(data);
  expect(incomplete.levels.has(11)).toBe(false);
  expect(incomplete.problems.get(10)).toMatch(/perfil de splitter/);
  expect(opticalPathLosses(incomplete,11)).toEqual([]);
});

test('separates calculated dBm from timestamped Zabbix RX on the selected route', async ({page}) => {
  const data = inventory();
  const onu = asset(90,'ONU-DE-TESTE','ont');
  const target = port(91,90,'RX GPON','in');
  (data.assets as unknown[]).push(onu);
  (data.ports as unknown[]).push(target);
  (data.links as unknown[]).push(link(92,10,91,'patch'));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({status:503,json:{}}));
  await page.route('**/api/v1/inventory', route => route.fulfill({json:data}));
  const now = Math.floor(Date.now()/1000);
  let pon = 1;
  let quality: 'fresh' | 'stale' = 'fresh';
  await page.route('**/api/v1/ports/*/detail', route => {
    const id = Number(route.request().url().match(/ports\/(\d+)\/detail/)?.[1]);
    return route.fulfill({json:{
      port:data.ports.find(item=>item.id===id),
      onu_rx:id===91 ? { quality,mode:'live',origin:'olt',pon_port_id:pon,expires_at:now+300,
        sample_at:now,dbm:-17.25,host:'OLT-FONTE-TESTE' } : null,
    }});
  });
  await page.goto('/');
  await page.getByRole('button', {name:'Inventário',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Inventário georreferenciado'});
  await panel.getByRole('combobox',{name:'Categoria'}).selectOption('cable');
  await panel.getByRole('button',{name:'Abrir diagrama · RAMAL-CTO-1'}).click();
  const diagram = page.getByRole('dialog',{name:/RAMAL-CTO-1/});
  await diagram.getByRole('button',{name:/^Fibra 1/}).click();
  await diagram.getByRole('button',{name:'Rastrear fibra',exact:true}).click();
  const power = diagram.getByRole('region',{name:'Potência no caminho selecionado'});
  await expect(power.getByText('Potência estimada',{exact:true})).toBeVisible();
  await expect(power.getByText('-6,75 dBm',{exact:true})).toBeVisible();
  await expect(power.getByText('Indisponível',{exact:true})).toBeVisible();
  await power.getByLabel('Ponto de avaliação').selectOption('91');
  await expect(power.getByText('-7,05 dBm',{exact:true})).toBeVisible();
  await expect(power.getByText('-17,25 dBm',{exact:true})).toBeVisible();
  await expect(power.getByText(/Fonte: Zabbix · Coletado pela OLT · OLT-FONTE-TESTE · \d/)).toBeVisible();
  await power.getByText('Perdas por componente (6)',{exact:true}).click();
  await expect(power.getByRole('rowheader',{name:'Splitter'})).toBeVisible();
  quality = 'stale';
  await power.getByRole('button',{name:'Atualizar medição do ponto'}).click();
  await expect(power.getByText(/Leitura histórica/)).toBeVisible();
  await expect(power.getByText('-17,25 dBm',{exact:true})).toBeVisible();
  pon = 999;
  await power.getByRole('button',{name:'Atualizar medição do ponto'}).click();
  await expect(power.getByText(/sem correspondência confirmada/)).toBeVisible();
  await expect(power.getByText('-17,25 dBm',{exact:true})).toHaveCount(0);
});
