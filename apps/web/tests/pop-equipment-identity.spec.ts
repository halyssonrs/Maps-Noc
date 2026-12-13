import { expect, test } from '@playwright/test';

test('código repetido oferece editar a unidade existente e mostra o painel sem recriar portas', async ({page})=>{
  const coordinates = [-46.64,-23.55];
  const location={name:'POP de teste',notes:'',geometry:{type:'Point',coordinates}};
  const asset={...location,site_id:1,mount_id:null,slot:null,vendor:null,model:null,template_id:null,capacity:null,cto_capacity:null,slot_count:null,serial_number:null};
  const sw={...asset,id:5,kind:'switch',code:'SW-TESTE',name:'Switch de teste',vendor:'Huawei',model:null as string|null,mount_id:2,slot:3,rack_height_u:1};
  const inventory={sites:[{...location,id:1,code:'POP-TESTE'}],
    assets:[{...asset,id:2,kind:'rack',code:'RK-TESTE',slot_count:12,capacity:12},sw],
    ports:[{id:6,asset_id:5,label:'SFP1',kind:'optical',direction:'out'}],equipment_templates:[],
    cables:[],cable_templates:[],fibers:[],links:[],customers:[],services:[],ctos:[],backbone:[]};
  let creates=0, updates=0;
  await page.route('**/api/v1/inventory',r=>r.fulfill({json:inventory}));
  await page.route('**/api/v1/inventory/assets',r=>{creates++;return r.fulfill({status:409,json:{detail:'Código em uso'}});});
  await page.route('**/api/v1/inventory/assets/5',r=>{
    expect(r.request().method()).toBe('PATCH');
    expect(r.request().postDataJSON()).toEqual({name:'Switch de teste',vendor:'Huawei',model:'S6730-H48X6C'});
    sw.model='S6730-H48X6C';updates++;
    return r.fulfill({json:{id:5,code:sw.code}});
  });
  await page.routeWebSocket('**/api/v1/noc/stream',s=>s.close());
  await page.goto('/');
  await page.getByRole('switch',{name:'Agrupar marcadores'}).uncheck();
  const map=page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy','false');
  await page.evaluate(center=>(window as any).__soulMap.jumpTo({center,zoom:17}),coordinates);
  await expect.poll(()=>page.evaluate(p=>{
    const m=(window as any).__soulMap;
    return m.queryRenderedFeatures(m.project(p),{layers:['noc-pop-site','noc-marker']})[0]?.properties.name==='POP-TESTE';
  },coordinates)).toBe(true);
  await map.locator('canvas').click();
  await page.getByRole('button',{name:'Equipamentos',exact:true}).click();
  await expect(page.getByRole('button',{name:'Editar equipamento SW-TESTE'})).toBeVisible();
  await page.getByRole('region',{name:'Ambiente do POP POP-TESTE'}).getByRole('button',{name:'Switch',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Novo equipamento'});
  await dialog.getByLabel('Código',{exact:true}).fill('SW-TESTE');
  await dialog.getByLabel('Nome',{exact:true}).fill('Outro cadastro');
  await dialog.getByRole('button',{name:'Cadastrar equipamento'}).click();
  await expect(dialog.getByRole('alert')).toContainText('Este código de equipamento já está em uso');
  expect(creates).toBe(0);
  await dialog.getByRole('button',{name:/Editar cadastro existente/}).click();
  const edit=page.getByRole('dialog',{name:'Editar equipamento'});
  await expect(edit.getByLabel('Código da unidade')).toHaveValue('SW-TESTE');
  await edit.getByLabel('Modelos de referência').selectOption('Huawei/S6730-H48X6C');
  await expect(edit.locator('img[data-network-panel="S6730-H48X6C"]')).toBeVisible();
  await edit.getByRole('button',{name:'Salvar equipamento'}).click();
  await expect(edit).toHaveCount(0);
  expect(updates).toBe(1);
  expect(creates).toBe(0);
  await page.getByRole('button',{name:'Visão do rack',exact:true}).click();
  await expect(page.locator('.rack-cabinet-device img[data-network-panel="S6730-H48X6C"]')).toBeVisible();
  await expect.poll(()=>page.locator('.rack-cabinet-device img[data-network-panel="S6730-H48X6C"]').evaluate(i=>(i as HTMLImageElement).naturalWidth)).toBeGreaterThan(100);
  expect(inventory.ports).toHaveLength(1);
});
