import { expect, test } from '@playwright/test';

const point = {type:'Point', coordinates:[-46.64,-23.55]};
const base = {name:'', notes:'', site_id:1, geometry:point, template_id:null, mount_id:null};
const assets = [
  {...base,id:20,kind:'dio',code:'DIO-LAB',name:'Painel de teste',capacity:2},
  {...base,id:21,kind:'splice',code:'CEO-A'},
  {...base,id:22,kind:'splice',code:'CEO-B'},
  {...base,id:23,kind:'switch',code:'SW-LAB'},
];
const port = (id: number, asset_id: number, label: string, direction: string, editor_fiber_id?: number) =>
  ({id,asset_id,label,direction,kind:'optical',editor_fiber_id});
const ports = [port(31,20,'IN-01','in'),port(32,20,'OUT-01','out'),port(33,23,'100GE0/0/1','out'),port(34,21,'IN A','in')];
const edge = (id: number, upstream_port_id: number, downstream_port_id: number, fiber_id: number | null = null) =>
  ({id,upstream_port_id,downstream_port_id,fiber_id,kind:fiber_id ? 'fiber' : 'patch'});
const links = [edge(40,31,32),edge(41,33,31),edge(42,32,34,52)];
const cable = (id:number,code:string,origin_asset_id:number,destination_asset_id:number) =>
  ({id,code,name:code,origin_asset_id,destination_asset_id,template_id:null,tube_count:1,geometry:{type:'LineString',coordinates:[point.coordinates,[-46.63,-23.55]]}});
const cables = [cable(10,'CABO-A',21,20),cable(11,'CABO-B',20,22),cable(12,'PIGTAIL-TERMINADO',20,21)];
const fibers = [{id:50,cable_id:10,strand:1,color:'#50b8ff'}, {id:51,cable_id:11,strand:2,color:'#ffa500'}, {id:52,cable_id:12,strand:1,color:'#59da9e'}];

test('POP abre bandeja do DIO e salva FO 1 do cabo A com FO 2 do cabo B sem editar cordões', async ({page}) => {
  await page.setViewportSize({width:1440,height:960});
  let saved = false;
  await page.route('**/api/v1/inventory',route=>route.fulfill({json:{
    sites:[{...base,id:1,code:'POP-DIO-TESTE',name:'POP laboratório'}], assets,cables,fibers,
    ports:saved ? [...ports,port(70,20,'FO 1','in',50),port(71,20,'FO 2','out',51),port(72,21,'FO 1','out',50),port(73,22,'FO 2','in',51)] : ports,
    links:saved ? [...links,edge(81,72,70,50),edge(82,71,73,51),{...edge(83,70,71),splice_in_edge_id:81,splice_out_edge_id:82}] : links,
    ctos:[],customers:[],services:[],backbone:[],cable_templates:[],equipment_templates:[],
  }}));
  await page.route('**/api/v1/inventory/splice-editor/20',route=>{
    if (route.request().method()==='POST') {
      expect(route.request().postDataJSON()).toEqual({revision:'1:0',positions:{},actions:[
        {op:'connect',source:{kind:'fiber',fiber_id:50,remote_pending:true},target:{kind:'fiber',fiber_id:51,remote_pending:true}},
      ]});
      saved = true;
    }
    return route.fulfill({json:{revision:saved?'2:1':'1:0',positions:{}}});
  });
  await page.routeWebSocket('**/api/v1/noc/stream',socket=>socket.close());
  await page.goto('/');
  await page.getByRole('textbox',{name:'Buscar endereço ou ativo'}).fill('POP-DIO-TESTE');
  await page.getByRole('button',{name:/^POP-DIO-TESTE/}).click();
  await page.getByRole('button',{name:'Abrir ambiente do POP'}).click();
  await page.getByRole('button',{name:'Esquema óptico',exact:true}).click();
  const panel = page.getByRole('region',{name:'Painel do DIO'});
  await expect(panel).toContainText('SW-LAB');
  await panel.getByRole('button',{name:'Fusões entre cabos'}).click();
  const editor = page.getByRole('region',{name:'Editor visual de fusões ópticas'});
  await expect(editor.getByRole('heading',{level:1})).toHaveText('DIO-LAB · Fusões entre cabos');
  const cablesGroup = editor.getByRole('group',{name:'Cabos do DIO'});
  const patched = cablesGroup.locator('details').filter({hasText:'PIGTAIL-TERMINADO'}).first();
  await patched.locator(':scope > summary').click();
  await patched.locator('summary').filter({hasText:/Tubo 1/}).click();
  await expect(patched).toContainText('Já terminada em pigtail neste painel');
  await expect(patched.getByRole('button',{name:/Usar FO/})).toHaveCount(0);
  const source = editor.getByLabel('Terminal de origem'), target = editor.getByLabel('Terminal de destino');
  await source.selectOption('f:50:source');
  await target.selectOption('f:51:target');
  await editor.getByRole('button',{name:'Preparar fusão'}).click();
  await editor.getByLabel('Porta remota da origem · FO 1').selectOption('pending');
  await editor.getByLabel('Porta remota do destino · FO 2').selectOption('pending');
  await editor.getByRole('button',{name:'Confirmar terminais'}).click();
  expect(saved).toBe(false);
  const list = editor.getByRole('group',{name:'Fusões e ligações'});
  await list.locator('summary').click();
  await expect(list.getByText('Fusão · Rascunho')).toBeVisible();
  await editor.getByRole('button',{name:'Salvar diagrama'}).click();
  await expect(editor.getByText('Diagrama salvo.',{exact:true})).toBeVisible();
  await expect(list).toContainText('CABO-A · FO 1 → CABO-B · FO 2');
  if (process.env.SOUL_DIO_SCREENSHOT) await editor.screenshot({path:process.env.SOUL_DIO_SCREENSHOT});
  const inbound = cablesGroup.locator(':scope > details').filter({hasText:'CABO-A'});
  await inbound.locator(':scope > summary').click();
  await inbound.getByRole('button',{name:'Ver cabo CABO-A'}).click();
  const cableView = page.getByRole('dialog',{name:'Diagrama do cabo · CABO-A'});
  await cableView.getByRole('button',{name:'Fusões na ponta Z · DIO-LAB'}).click();
  await expect(cableView).not.toBeVisible();
  await expect(editor.getByRole('heading',{level:1})).toHaveText('DIO-LAB · Fusões entre cabos');
  await editor.getByRole('button',{name:'Voltar ao POP'}).click();
  await expect(panel).toContainText('SW-LAB');
  await expect(panel).toContainText('PIGTAIL-TERMINADO · FO 1');
});
