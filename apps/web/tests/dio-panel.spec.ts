import { expect, test } from '@playwright/test';
import { suggestedDioCapacity } from '../src/dioTopology';

test('sugere somente a quantidade inequívoca de fibras informada no modelo', () => {
  for (const [model, expected] of [
    ['DIO FIT AC 144FO SC/APC - 6U', 144], ['DIO 36 FO', 36], ['DIO 72fo Office Double', 72],
    ['DIO Balanceado 4U', undefined], ['DIO 12/24 FO', undefined], ['DIO 12 FO ou 24 FO', undefined],
    ['Patch panel 12 portas PoE', undefined], ['DIO 145 FO', undefined],
  ] as const) expect(suggestedDioCapacity(model), model).toBe(expected);
});

test('prepara DIO de 12 FO com pares e termina as fibras no traçado real até a CEO', async ({ page },testInfo) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1','Requer PostgreSQL descartável.');
  const base = '/api/v1/inventory';
  const tag=Date.now();
  const point=[-39.48,-5.32], far=[-39.49,-5.33];
  async function post(path:string, data:object) {
    const r=await page.request.post(base+path,{data}); expect(r.status(),await r.text()).toBe(201);
    return (await r.json()).id;
  }
  const site=await post('/sites',{code:`POP-DIO-${tag}`,name:'POP teste DIO',point});
  const dio=await post('/assets',{code:`DIO-${tag}`,name:'DIO 12 FO',kind:'dio',site_id:site,capacity:12,point});
  const olt=await post('/assets',{code:`OLT-${tag}`,name:'OLT teste',kind:'olt',site_id:site,point});
  const pole=await post('/assets',{code:`POSTE-${tag}`,name:'Poste',kind:'pole',point:far});
  const ceo=await post('/assets',{code:`CEO-${tag}`,name:'CEO',kind:'splice',point:far,mount_id:pole});
  const front=await post('/ports',{asset_id:dio,label:'1',kind:'optical',direction:'in'});
  const pon=await post('/ports',{asset_id:olt,label:'PON 1',kind:'pon',direction:'out'});
  const links=await (await page.request.get(base)).json();
  const model=links.equipment_templates.find((t:any)=>t.kind==='patch_cord'&&t.code==='COR-OS2-SIMPLEX-SC-UPC-SC-UPC');
  await post('/links',{kind:'patch',upstream_port_id:pon,downstream_port_id:front,cord_template_id:model.id});
  const cable=await post('/cables',{code:`CABO-${tag}`,name:'Cabo externo',line:[far,point],strand_count:12,tube_count:1,
    origin_asset_id:ceo,destination_site_id:site});
  await page.routeWebSocket('**/api/v1/noc/stream', socket=>socket.close());
  await page.goto('/');
  await page.getByRole('switch',{name:'Agrupar marcadores'}).uncheck();
  const map=page.getByTestId('map-canvas'); await expect(map).toHaveAttribute('aria-busy','false');
  await page.evaluate(point=>(window as any).__soulMap.jumpTo({center:point,zoom:17}),point);
  await expect.poll(()=>page.evaluate(p=> (window as any).__soulMap.queryRenderedFeatures((window as any).__soulMap.project(p),{layers:['noc-pop-site','noc-marker']})[0]?.properties.name,point)).toBe(`POP-DIO-${tag}`);
  await map.locator('canvas').click();
  await page.getByRole('button',{name:'Esquema óptico',exact:true}).click();
  const panel=page.getByRole('region',{name:'Painel do DIO'});
  await expect(panel).toBeVisible();
  await panel.getByRole('button',{name:'Preparar posições frente/traseira'}).click();
  await expect(panel).toContainText('Posições preparadas');
  await expect(panel.locator('.dio-position')).toHaveCount(12);
  await expect(panel.locator('.dio-position').first()).toContainText('PON 1');
  await panel.getByLabel('Cabo para a caixa').selectOption(String(cable));
  await expect(panel).toContainText('O sentido do traçado será invertido');
  await panel.getByRole('checkbox',{name:/Confirmo que/}).check();
  await panel.getByRole('button',{name:'Registrar terminações do cabo'}).click();
  await expect(panel).toContainText('Fibras terminadas');
  await expect(panel.locator('.dio-position').first()).toContainText('FO 1');
  const snapshot=await (await page.request.get(base)).json();
  expect(snapshot.links.filter((e:any)=>snapshot.fibers.some((f:any)=>f.cable_id===cable&&f.id===e.fiber_id))).toHaveLength(12);
  await panel.screenshot({path:testInfo.outputPath('dio-12fo.png')});
});
