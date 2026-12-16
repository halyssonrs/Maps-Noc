import { expect, test } from '@playwright/test';

test('seleciona módulo GPON e Ethernet por porta e mantém o vínculo independente do cabo', async ({ page }, testInfo) => {
  const coordinates = [-46.64, -23.55];
  const record = { name: '', notes:'', site_id:1, geometry:{type:'Point',coordinates} };
  const baseAsset = {...record,mount_id:2,vendor:'Huawei'};
  const assets = [
    {...baseAsset,id:2,kind:'rack',code:'RK-MOD',mount_id:null,capacity:8,slot_count:8},
    {...baseAsset,id:3,kind:'olt',code:'OLT-LAB',slot:6,model:'MA5801-GP08'},
    {...baseAsset,id:4,kind:'switch',code:'SW-LAB',slot:4,model:'S6730-H24X6C'},
    {...baseAsset,id:5,kind:'router',code:'CCR-LAB',slot:2,vendor:'MikroTik',model:'CCR2216-1G-12XS-2XQ'},
    {...baseAsset,id:6,kind:'dio',code:'DIO-LAB',slot:1,model:'DIO 12'},
  ];
  const port = (id:number,asset_id:number,label:string,kind:string) => ({id,asset_id,label,kind,direction:'out',
    technology:'gpon',media:'smf',connector:null,tx_class:null,tx_power_dbm:null,rx_power_dbm:null,
    min_rx_dbm:null,max_loss_db:null,zabbix_item_key:null,zabbix_metric_role:null,zabbix_max_age_seconds:300,
    revision:1,notes:'',module_profile_code:null as string|null,module_form_factor:null as string|null,
    module_part_number:null as string|null,module_profile_label:null as string|null});
  const ports = [port(10,3,'PON 1','pon'),port(20,4,'XGE 1','optical'),port(30,5,'QSFP28 1','optical'),
    port(40,6,'IN 1','optical'),port(31,5,'RJ45 1','ethernet')];
  const catalogue = [
    {code:'GPON-CP',label:'GPON SFP C+',family:'GPON',form_factor:'SFP',variant:'C+',commercial:false},
    {code:'GPON-CPPP',label:'GPON SFP C+++ (comercial)',family:'GPON',form_factor:'SFP',variant:'C+++',commercial:true},
    {code:'ETH-SFPPLUS-LR',label:'SFP+ 10G LR',family:'ETHERNET',form_factor:'SFP+',variant:'LR',commercial:false,nominal_reach_m:10000},
    {code:'ETH-SFPPLUS-DUPLEX100',label:'SFP+ 10G duplex SMF 100 km (comercial)',family:'ETHERNET',form_factor:'SFP+',variant:'Duplex SMF',commercial:true,nominal_reach_m:100000},
    {code:'ETH-SFPPLUS-BIDI60',label:'SFP+ 10G BiDi BX60',family:'ETHERNET',form_factor:'SFP+',variant:'BiDi',commercial:true,nominal_reach_m:60000},
    {code:'ETH-QSFP28-ZR4',label:'QSFP28 100G ZR4 (comercial)',family:'ETHERNET',form_factor:'QSFP28',variant:'ZR4',commercial:true,nominal_reach_m:80000}
  ];
  const inventory={sites:[{...record,id:1,name:'POP laboratório',code:'POP-MOD-LAB'}],assets,ports,
    links:[{id:1,upstream_port_id:10,downstream_port_id:40,kind:'patch'}],cables:[],cable_templates:[],fibers:[],
    customers:[],services:[],ctos:[],backbone:[],equipment_templates:[]};
  const detail=(id:number)=>{
    const p=ports.find(p=>p.id===id)!;
    return {port:p,asset:assets.find(a=>a.id===p.asset_id),site:inventory.sites[0],service:null,zabbix:null,history:[],
      module_profiles: catalogue.filter(m=>p.kind==='pon'?m.family==='GPON':m.family==='ETHERNET')};
  };
  await page.route('**/api/v1/inventory',r=>r.fulfill({json:inventory}));
  await page.route('**/api/v1/monitoring/status',r=>r.fulfill({json:{sync:{mode:null},assets:[]}}));
  await page.route('**/api/v1/monitoring/port-states?*',r=>r.fulfill({json:{mode:null,generated_at:1,ports:[]}}));
  await page.route('**/api/v1/ports/*/detail',r=>r.fulfill({json:detail(Number(r.request().url().split('/').at(-2)))}));
  const writes:number[]=[];
  await page.route('**/api/v1/ports/*/optical',r=>{
    const id=Number(r.request().url().split('/').at(-2)); const update=r.request().postDataJSON();
    const item=ports.find(p=>p.id===id)!;
    expect(update.revision).toBe(item.revision);
    const profile=catalogue.find(m=>m.code===update.module_profile_code)!;
    expect(profile.form_factor).toBe(update.module_form_factor);
    expect(update.tx_power_dbm).toBeNull();
    Object.assign(item,update,{module_profile_label:profile.label,revision:item.revision+1});
    writes.push(id); return r.fulfill({json:detail(id)});
  });
  await page.routeWebSocket('**/api/v1/noc/stream',socket=>socket.close());
  await page.goto('/');
  await page.getByRole('switch',{name:'Agrupar marcadores'}).uncheck();
  const map=page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy','false');
  await page.evaluate(center=>(window as any).__soulMap.jumpTo({center,zoom:17}),coordinates);
  await expect.poll(()=>page.evaluate(p=>{
    const m=(window as any).__soulMap;
    return m.queryRenderedFeatures(m.project(p),{layers:['noc-pop-site','noc-marker']})[0]?.properties.name;
  },coordinates)).toBe('POP-MOD-LAB');
  await map.locator('canvas').click();
  await page.getByRole('button',{name:'Cabeamento',exact:true}).click();
  const board=page.getByRole('region',{name:'Editor de cabeamento do rack'});
  for (const [label,factor,profile] of [
    ['OLT-LAB · PON 1','SFP','GPON-CPPP'],
    ['SW-LAB · XGE 1','SFP+','ETH-SFPPLUS-DUPLEX100'],
    ['CCR-LAB · QSFP28 1','QSFP28','ETH-QSFP28-ZR4']
  ]) {
    await board.locator('button').and(board.getByRole('button',{name:new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))})).click();
    await board.getByRole('button',{name:'Selecionar módulo óptico'}).click();
    const modal=page.getByRole('complementary',{name:'Informações da porta'});
    await modal.getByLabel('Formato aprovado para a porta').selectOption(factor);
    const picker=modal.getByLabel('Perfil do módulo óptico');
    if (factor==='SFP+') await expect(picker.locator('option[value="ETH-QSFP28-ZR4"]')).toHaveCount(0);
    if (profile==='ETH-SFPPLUS-DUPLEX100') {
      await expect(picker.locator('option[value="ETH-SFPPLUS-LR"]')).toHaveText(/até 10 km nominal/);
      await expect(picker.locator('option[value="ETH-SFPPLUS-DUPLEX100"]')).toHaveText(/até 100 km nominal/);
      await expect(picker.locator('option[value="ETH-SFPPLUS-BIDI60"]')).toHaveText(/até 60 km nominal/);
    }
    await picker.selectOption(profile);
    if (profile==='GPON-CPPP') {
      await expect(modal.getByText(/Designação comercial/)).toBeVisible();
      await modal.screenshot({path:testInfo.outputPath('modulo-gpon.png')});
    }
    await modal.getByLabel('Fabricante, modelo ou P/N').fill('Modelo fictício');
    await modal.getByRole('button',{name:'Salvar',exact:true}).click();
    await expect(modal.getByText('Configuração óptica salva.')).toBeVisible();
    await modal.getByRole('button',{name:'Fechar detalhes'}).click();
    await expect(board.getByText(catalogue.find(m=>m.code===profile)!.label,{exact:true})).toBeVisible();
  }
  await expect(board.locator('path[data-wire-link="1"]')).toBeVisible();
  await board.locator('button').and(board.getByRole('button',{name:/DIO-LAB · IN 1/})).click();
  await expect(board.getByRole('button',{name:'Selecionar módulo óptico'})).toHaveCount(0);
  expect(writes).toEqual([10,20,30]);
  await board.screenshot({path:testInfo.outputPath('rack-modulos-opticos.png')});
});
