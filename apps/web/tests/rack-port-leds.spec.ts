import { expect, test } from '@playwright/test';

test('LEDs por interface no rack, sem inferir tráfego, com atualização e proteção contra estado antigo', async ({page}, testInfo) => {
  test.setTimeout(45_000);
  const coordinates = [-46.64,-23.55];
  const record = { name: '', notes: '', site_id: 1, geometry: { type: 'Point', coordinates } };
  const asset = { ...record, mount_id: 2, vendor: 'Huawei', model: 'S6730-H24X6C' };
  const port = (id:number, asset_id:number, label:string) => ({ id,asset_id,label,kind:'optical',direction:'out' });
  const inventory = {
    sites: [{...record,id:1,name:'POP laboratório',code:'POP-LED-LAB'}],
    assets: [
      {...asset,id:2,kind:'rack',code:'RK-LAB',mount_id:null,capacity:8,slot_count:8},
      {...asset,id:3,kind:'switch',code:'SW-LAB',slot:7},
      {...asset,id:4,kind:'router',code:'CCR-LAB',slot:5,vendor:'MikroTik',model:'CCR2116-12G-4S+'},
      {...asset,id:5,kind:'dio',code:'DIO-LAB',slot:3,vendor:null,model:null},
    ],
    ports:[port(10,3,'XGE 1'),port(11,3,'XGE 2'),port(12,3,'XGE 3'),port(13,3,'XGE 4'),
      port(20,4,'SFP+ 1'),port(21,4,'SFP+ 2'),port(30,5,'IN 01')],
    links:[
      {id:1,upstream_port_id:10,downstream_port_id:20,kind:'patch'},
      {id:2,upstream_port_id:11,downstream_port_id:21,kind:'patch'},
      {id:3,upstream_port_id:12,downstream_port_id:30,kind:'patch'},
    ],
    cables:[], cable_templates:[], fibers:[], customers:[],services:[],ctos:[],backbone:[],equipment_templates:[],
  };
  let online = true;
  let requests = 0;
  const read = (port_id:number,state:string, valid_for_seconds=100) => ({port_id,state,sample_at:1000,valid_for_seconds});
  await page.route('**/api/v1/inventory', r=>r.fulfill({json:inventory}));
  await page.route('**/api/v1/monitoring/status', r=>r.fulfill({json:{sync:{mode:'demo'},assets:[]}}));
  await page.route('**/api/v1/monitoring/port-states?site_id=1', r=>{
    requests++;
    return r.fulfill({json:{mode:'demo',generated_at:1000,ports:online ?
      [read(10,'online'),read(11,'offline'),read(13,'online'),read(20,'online'),read(21,'offline'),read(30,'online')] :
      [read(10,'offline'),read(11,'online'),read(20,'online',1),read(21,'offline')]}});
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
  },coordinates)).toBe('POP-LED-LAB');
  await map.locator('canvas').click();
  const cabinet = page.getByRole('region',{name:'Vista frontal do rack'});
  const led = (id:number)=>cabinet.locator(`[data-led-port="${id}"]`);
  await expect(led(10)).toHaveAttribute('data-led-state','online');
  await expect(led(11)).toHaveAttribute('data-led-state','offline');
  await expect(led(12)).toHaveAttribute('data-led-state','unknown');
  await expect(led(13)).toHaveCount(0);
  await expect(led(30)).toHaveCount(0);
  await expect(page.getByText('Monitoramento simulado',{exact:true})).toBeVisible();
  expect(await led(10).evaluate(e=>getComputedStyle(e).animationName)).toBe('rack-link-led-pulse');
  expect(await led(11).evaluate(e=>getComputedStyle(e).animationName)).toBe('none');
  await cabinet.screenshot({path:testInfo.outputPath('rack-leds-3d.png'),animations:'allow'});
  await page.emulateMedia({reducedMotion:'reduce'});
  expect(await led(10).evaluate(e=>getComputedStyle(e).animationName)).toBe('none');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.getByRole('button',{name:'Fechar porta do rack'}).click();
  await expect(led(10)).toHaveCount(0);
  await page.getByRole('button',{name:'Abrir porta do rack'}).click();
  await page.getByRole('button',{name:'Elevação 2D'}).click();
  await expect(led(10)).toHaveAttribute('data-led-state','online');
  await page.getByRole('button',{name:'Cabeamento',exact:true}).click();
  const board=page.getByRole('region',{name:'Editor de cabeamento do rack'});
  const wireLed=(id:number)=>board.locator(`[data-led-port="${id}"]`);
  await expect(wireLed(10)).toHaveAttribute('data-led-state','online');
  await expect(wireLed(11)).toHaveAttribute('data-led-state','offline');
  await expect(wireLed(12)).toHaveAttribute('data-led-state','unknown');
  await expect(wireLed(13)).toHaveCount(0);
  await expect(wireLed(30)).toHaveCount(0);
  await board.screenshot({path:testInfo.outputPath('rack-leds-portas.png'),animations:'allow'});
  online=false;
  // Poll updates without a reload. A short-lived reading must expire independently.
  await expect(wireLed(10)).toHaveAttribute('data-led-state','offline',{timeout:20_000});
  await expect(wireLed(11)).toHaveAttribute('data-led-state','online');
  await expect(wireLed(20)).toHaveAttribute('data-led-state','unknown',{timeout:3000});
  expect(requests).toBeGreaterThanOrEqual(2);

  // Configure the exact interface item from the POP itself, using the existing audited port API.
  const detail = {port:{...inventory.ports[0],technology:'ethernet',media:'smf',connector:'LC/UPC',revision:1,
    notes:'',zabbix_item_key:null,zabbix_metric_role:null,zabbix_max_age_seconds:300,tx_class:null,
    tx_power_dbm:null,rx_power_dbm:null,min_rx_dbm:null,max_loss_db:null},
    asset:inventory.assets[1],site:inventory.sites[0],service:null,zabbix:null,history:[]};
  await page.route('**/api/v1/ports/10/detail',r=>r.fulfill({json:detail}));
  let saved=false;
  await page.route('**/api/v1/ports/10/optical',r=>{
    expect(r.request().method()).toBe('PATCH');
    const update=r.request().postDataJSON();
    expect(update).toMatchObject({revision:1,zabbix_item_key:'net.if.status[ifOperStatus.1]',zabbix_metric_role:'interface_state'});
    saved=true;
    return r.fulfill({json:{...detail,port:{...detail.port,...update,revision:2}}});
  });
  await page.locator('.pop-equipment-list').getByRole('button',{name:/SW-LAB/}).click();
  await page.locator('.pop-port-table .pop-table-row').filter({hasText:'XGE 1'}).getByRole('button',{name:'Detalhes'}).click();
  const info=page.getByRole('complementary',{name:'Informações da porta'});
  await info.getByLabel('Chave do item').fill('net.if.status[ifOperStatus.1]');
  await info.getByLabel('Papel da métrica').selectOption('interface_state');
  await info.getByRole('button',{name:'Salvar',exact:true}).click();
  await expect(info.getByText('Configuração óptica salva.')).toBeVisible();
  expect(saved).toBe(true);
  await info.getByRole('button',{name:'Fechar detalhes'}).click();
  await expect(info).toHaveCount(0);
});
