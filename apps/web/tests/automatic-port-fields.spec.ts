import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { oltPanelCatalog } from '../src/oltPanelCatalog';
import { networkPanelCatalog } from '../src/networkPanelCatalog';

test('catálogo físico cobre todas as referências visuais',()=>{
  const data=JSON.parse(readFileSync('../api/app/hardware_port_profiles.json','utf8'));
  for(const profile of [...oltPanelCatalog,...networkPanelCatalog]) {
    expect(data.some((row:any)=>row.vendor===profile.vendor&&row.model===profile.model)).toBeTruthy();
  }
});

test('seleção de SW, DIO e OLT modular envia perfil físico na operação de cadastro',async({page})=>{
  const coords=[-46.64,-23.55];
  const location={name:'POP teste',notes:'',geometry:{type:'Point',coordinates:coords}};
  const rack={...location,id:2,code:'RK-TESTE',site_id:1,kind:'rack',capacity:24,slot_count:24};
  const inventory={sites:[{...location,id:1,code:'POP-PORTAS'}],assets:[rack,{...location,id:3,site_id:1,code:'SW-SEM',kind:'switch',vendor:'Huawei',model:null,template_id:null,mount_id:2,slot:3,rack_height_u:1}],
    ports:[],equipment_templates:[{id:51,kind:'olt',vendor:'Huawei',model:'MA5800-X2',name:'Huawei MA5800-X2',code:'OLT-T51',capacity:null,slot_count:null,rack_height_u:2,ports:[],has_image:false}],
    cables:[],cable_templates:[],fibers:[],links:[],customers:[],services:[],ctos:[],backbone:[]};
  const profiles=JSON.parse(readFileSync('../api/app/hardware_port_profiles.json','utf8'));
  const submitted:any[]=[];
  const edited:any[]=[];
  await page.route('**/api/v1/inventory',r=>r.fulfill({json:inventory}));
  await page.route('**/api/v1/inventory/port-catalog',r=>r.fulfill({json:profiles}));
  await page.route('**/api/v1/inventory/assets',r=>{
    submitted.push(r.request().postDataJSON());
    return r.fulfill({status:201,json:{id:30+submitted.length,code:'TESTE-'+submitted.length}});
  });
  await page.route('**/api/v1/inventory/assets/3',r=>{
    expect(r.request().method()).toBe('PATCH');edited.push(r.request().postDataJSON());
    return r.fulfill({json:{id:3}});
  });
  await page.routeWebSocket('**/api/v1/noc/stream',s=>s.close());
  await page.goto('/');
  await page.getByRole('switch',{name:'Agrupar marcadores'}).uncheck();
  const map=page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy','false');
  await page.evaluate(center=>(window as any).__soulMap.jumpTo({center,zoom:17}),coords);
  await expect.poll(()=>page.evaluate(p=>{
    const m=(window as any).__soulMap;return m.queryRenderedFeatures(m.project(p),{layers:['noc-pop-site','noc-marker']})[0]?.properties.name==='POP-PORTAS';
  },coords)).toBe(true);
  await map.locator('canvas').click();
  const pop=page.getByRole('region',{name:'Ambiente do POP POP-PORTAS'});
  await pop.getByRole('button',{name:'Equipamentos',exact:true}).click();
  await pop.getByRole('button',{name:'Editar equipamento SW-SEM'}).click();
  const edit=page.getByRole('dialog',{name:'Editar equipamento'});
  await edit.getByLabel('Modelos de referência').selectOption('Huawei/S6730-H48X6C');
  await expect(edit.getByLabel('Gerar portas físicas ao salvar')).toBeChecked();
  await edit.getByRole('button',{name:'Salvar equipamento'}).click();
  await expect(edit).toHaveCount(0);
  expect(edited[0]).toMatchObject({vendor:'Huawei',model:'S6730-H48X6C',port_plan:{boards:[]}});
  await pop.getByRole('button',{name:'Switch',exact:true}).click();
  let modal=page.getByRole('dialog',{name:'Novo equipamento'});
  await modal.getByLabel('Nome',{exact:true}).fill('Switch de teste');
  await modal.getByLabel('Modelos de referência').selectOption('Huawei/S6730-H48X6C');
  await expect(modal.getByText(/48 SFP\+/)).toBeVisible();
  await expect(modal.getByLabel('Gerar portas físicas ao salvar')).toBeChecked();
  await modal.getByRole('button',{name:'Cadastrar equipamento'}).click();
  await expect(modal).toHaveCount(0);
  expect(submitted[0]).toMatchObject({kind:'switch',vendor:'Huawei',model:'S6730-H48X6C',port_plan:{boards:[],uplinks:{},combo_copper:[]}});
  await pop.getByRole('button',{name:'DIO',exact:true}).click();
  modal=page.getByRole('dialog',{name:'Novo equipamento'});
  await modal.getByLabel('Código',{exact:true}).fill('DIO-TESTE');
  await modal.getByLabel('Nome',{exact:true}).fill('DIO 12');
  await modal.getByLabel('Capacidade física (FO)').fill('12');
  await expect(modal.getByText(/12 posições, 24 pontas/)).toBeVisible();
  await modal.getByRole('button',{name:'Cadastrar equipamento'}).click();
  await expect(modal).toHaveCount(0);
  expect(submitted[1]).toMatchObject({kind:'dio',capacity:12,port_plan:{boards:[]}});
  await pop.getByRole('button',{name:'OLT',exact:true}).click();
  modal=page.getByRole('dialog',{name:'Novo equipamento'});
  await modal.getByLabel('Nome',{exact:true}).fill('OLT teste');
  await modal.getByLabel('Modelo do catálogo').selectOption('51');
  await modal.getByRole('button',{name:'Adicionar placa PON instalada'}).click();
  await modal.getByLabel('Slot instalado').selectOption('1');
  await modal.getByLabel('Portas da placa').selectOption('16');
  await modal.getByText('Uplinks das placas instaladas').click();
  await modal.getByLabel('SFP+', {exact:true}).fill('4');
  await modal.getByRole('button',{name:'Cadastrar equipamento'}).click();
  await expect(modal).toHaveCount(0);
  expect(submitted[2]).toMatchObject({kind:'olt',template_id:51,port_plan:{boards:[{slot:1,ports:16,technology:'gpon'}],uplinks:{'SFP+':4}}});
});

test('unidade importada sem portas explica a foto e oferece geração confirmada sem mudar o modelo', async ({page})=>{
  const coords=[-46.64,-23.55];
  const location={name:'POP de teste',notes:'',geometry:{type:'Point',coordinates:coords}};
  const model='Switch Huawei CloudEngine S6730-H24X6C 100GB';
  const profiles=JSON.parse(readFileSync('../api/app/hardware_port_profiles.json','utf8'));
  const physical=profiles.find((p:any)=>p.model==='S6730-H24X6C');
  const inventory:any={sites:[{...location,id:1,code:'POP-TESTE-PORTAS'}],assets:[
    {...location,id:3,site_id:1,code:'SW-IMPORTADO',kind:'switch',vendor:'Huawei',model,template_id:51},
    {...location,id:4,site_id:1,code:'EQUIP-CATALOGO',kind:'equipment',vendor:'Fabricante fictício',model:'Modelo Fictício',template_id:52},
    {...location,id:5,site_id:1,code:'SW-DESCONHECIDO',kind:'switch',vendor:'Fabricante fictício',model:'Desconhecido',template_id:null}
  ],ports:[],equipment_templates:[
    {id:51,kind:'switch',vendor:'Huawei',model,name:model,code:'SW-T51',capacity:null,ports:[],has_image:false},
    {id:52,kind:'equipment',vendor:'Fabricante fictício',model:'Modelo Fictício',name:'Modelo Fictício',code:'SW-T52',capacity:null,
      ports:[{label:'ETH1',kind:'ethernet',direction:'out'}],has_image:false}
  ],cables:[],cable_templates:[],fibers:[],links:[],customers:[],services:[],ctos:[],backbone:[]};
  const edited:any[]=[];
  await page.route('**/api/v1/inventory',r=>r.fulfill({json:inventory}));
  await page.route('**/api/v1/inventory/port-catalog',r=>r.fulfill({json:profiles}));
  await page.route('**/api/v1/inventory/assets/3',r=>{
    expect(r.request().method()).toBe('PATCH');
    edited.push(r.request().postDataJSON());
    inventory.ports=physical.ports.map(([label,kind]:string[],i:number)=>({id:i+100,asset_id:3,label,kind,direction:'out'}));
    return r.fulfill({json:{id:3}});
  });
  await page.routeWebSocket('**/api/v1/noc/stream',s=>s.close());
  await page.goto('/');
  await page.getByRole('switch',{name:'Agrupar marcadores'}).uncheck();
  const map=page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy','false');
  await page.evaluate(center=>(window as any).__soulMap.jumpTo({center,zoom:17}),coords);
  await expect.poll(()=>page.evaluate(p=>{
    const m=(window as any).__soulMap;return m.queryRenderedFeatures(m.project(p),{layers:['noc-pop-site','noc-marker']})[0]?.properties.name==='POP-TESTE-PORTAS';
  },coords)).toBe(true);
  await map.locator('canvas').click();
  const pop=page.getByRole('region',{name:'Ambiente do POP POP-TESTE-PORTAS'});
  await pop.getByRole('button',{name:'Equipamentos',exact:true}).click();
  await pop.locator('.pop-record').filter({hasText:'SW-IMPORTADO'}).getByRole('button',{name:'Ver portas'}).click();
  await expect(pop.getByText('Nenhuma porta cadastrada no inventário.',{exact:false})).toBeVisible();
  await expect(pop.getByText('O catálogo possui 31 portas de referência para este equipamento.')).toBeVisible();
  await pop.getByRole('button',{name:'Cadastrar portas do modelo'}).click();
  const edit=page.getByRole('dialog',{name:'Editar equipamento'});
  await expect(edit.getByLabel('Gerar portas físicas ao salvar')).toBeChecked();
  await expect(edit.getByText('1 RJ45 · 24 SFP+ · 6 QSFP28.',{exact:true})).toBeVisible();
  expect(edited).toHaveLength(0);
  await edit.getByRole('button',{name:'Salvar equipamento'}).click();
  await expect(edit).toHaveCount(0);
  expect(edited[0]).toMatchObject({port_plan:{boards:[],uplinks:{},combo_copper:[]}});
  expect(edited[0]).not.toHaveProperty('model');
  await expect(pop.getByText('XGigabitEthernet0/0/24',{exact:true})).toBeVisible();
  await expect(pop.getByText('Nenhuma porta cadastrada no inventário.',{exact:false})).toHaveCount(0);

  await pop.getByRole('button',{name:'Equipamentos',exact:true}).click();
  await pop.locator('.pop-record').filter({hasText:'EQUIP-CATALOGO'}).getByRole('button',{name:'Ver portas'}).click();
  await expect(pop.getByText('O catálogo possui 1 porta de referência para este equipamento.')).toBeVisible();
  await pop.getByRole('button',{name:'Cadastrar portas do modelo'}).click();
  await expect(edit.getByLabel('Gerar portas físicas ao salvar')).toBeChecked();
  await expect(edit.getByText(/1 porta definida no catálogo vinculado/)).toBeVisible();
  await edit.getByRole('button',{name:'Cancelar'}).click();
  await pop.getByRole('button',{name:'Equipamentos',exact:true}).click();
  await pop.locator('.pop-record').filter({hasText:'SW-DESCONHECIDO'}).getByRole('button',{name:'Ver portas'}).click();
  await expect(pop.getByText(/Sem perfil de portas confirmado/)).toBeVisible();
  await expect(pop.getByRole('button',{name:'Cadastrar portas do modelo'})).toHaveCount(0);
});
