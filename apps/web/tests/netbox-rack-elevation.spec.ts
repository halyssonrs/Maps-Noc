import { expect, test } from '@playwright/test';
import { createEquipmentPhotoLookup } from '../src/EquipmentPhoto';
import type { Asset, EquipmentTemplate } from '../src/inventory';

test('mantém vínculo explícito e não adivinha fotos por identidade ambígua', () => {
  const photo = { id: 20, kind: 'olt', vendor: 'Fabricante fictício', model: 'OLT-X', has_image: true } as EquipmentTemplate;
  const withNoPhoto = { ...photo, id: 21, has_image: false };
  const unit = { kind: 'olt', vendor: photo.vendor, model: photo.model, template_id: null } as Asset;
  expect(createEquipmentPhotoLookup([photo])(unit)?.id).toBe(photo.id);
  expect(createEquipmentPhotoLookup([photo, withNoPhoto])(unit)).toBeUndefined();
  expect(createEquipmentPhotoLookup([photo, withNoPhoto])({ ...unit, template_id: 20 })?.id).toBe(20);
  expect(createEquipmentPhotoLookup([photo, withNoPhoto])({ ...unit, template_id: 21 })?.id).toBe(20);
  expect(createEquipmentPhotoLookup([photo, withNoPhoto, { ...photo, id: 22 }])({ ...unit, template_id: 21 })).toBeUndefined();
  expect(createEquipmentPhotoLookup([photo, withNoPhoto])({ ...unit, model: 'OLT-X V2', template_id: 21 })).toBeUndefined();
  expect(createEquipmentPhotoLookup([photo])({ ...unit, vendor: null })).toBeUndefined();
  expect(createEquipmentPhotoLookup([photo])({ ...unit, kind: 'switch' })).toBeUndefined();
  expect(createEquipmentPhotoLookup([photo])({ ...unit, kind: 'equipment' })?.id).toBe(20);
  expect(createEquipmentPhotoLookup([photo, { ...photo, id:22, kind:'switch' }])({ ...unit, kind:'equipment' })).toBeUndefined();
  expect(createEquipmentPhotoLookup([photo])({ ...unit, kind:'equipment', model:'OLT-X V2' })).toBeUndefined();
});

test('abre o rack do POP, alterna as faces e mostra a ocupação multi-U do NetBox', async ({ page }, testInfo) => {
  const point = [-46.64, -23.55];
  const record = { name: '', notes: '', site_id: 1, geometry: { type: 'Point', coordinates: point } };
  const vendor = 'Parks de teste';
  const model = 'OLT fictícia 8P';
  const asset = { ...record, mount_id: null, slot: null, vendor: null, model: null, serial_number: null };
  const inventory = {
    sites: [{ ...record, id: 1, code: 'POP-RACK-FICTICIO', name: 'POP de teste' }],
    assets: [
      { ...asset, id: 2, kind: 'rack', code: 'RK-01', capacity: 10, slot_count: 10, name: 'Rack fictício' },
      { ...asset, id: 3, kind: 'olt', code: 'OLT-FRENTE', marker_color: 'blue', vendor, model },
      { ...asset, id: 4, kind: 'olt', code: 'OLT-TRAS', marker_color: 'yellow', vendor, model },
      { ...asset, id: 5, kind: 'server', code: 'SERVIDOR', marker_color: 'purple' },
      { ...asset, id: 6, kind: 'router', code: 'ROTEADOR-0U' },
      { ...asset, id: 7, kind: 'rack', code: 'RK-LOCAL', capacity: 9, slot_count: 9 },
      { ...asset, id: 8, kind: 'switch', code: 'SW-LOCAL', mount_id: 7, slot: 3 },
      { ...asset, id: 9, kind: 'olt', code: 'OLT-LOCAL', mount_id: 7, slot: 2,
        vendor: ' PARKS de teste ', model: 'olt fictícia   8p' },
      { ...asset, id: 10, kind: 'olt', code: 'OLT-VARIANTE', mount_id: 7, slot: 1, vendor, model: 'OLT fictícia 16P' },
      { ...asset, id: 11, kind: 'dio', code: 'DIO-01', vendor: 'Catálogo de teste', model: 'DIO 24F fictício' },
      { ...asset, id: 12, kind: 'switch', code: 'SW-01', model: 'Switch fictício' },
      { ...asset, id: 13, kind: 'optical_module', code: 'MOD-01' },
      { ...asset, id: 14, kind: 'olt', code: 'OLT-MULTIU-LOCAL', mount_id: 7, slot: 4,
        rack_height_u: 6, vendor: 'Huawei', model: 'MA5800-X7' },
      { ...asset, id: 15, kind: 'equipment', code: 'SW-IMPORTADO', vendor: 'Huawei', model: 'Switch Huawei CloudEngine S6730-H24X6C 100GB', template_id: 21 },
      { ...asset, id: 16, kind: 'equipment', code: 'OLT-IMPORTADA', vendor: 'Parks', model: 'OLT Parks Fiberlink 30028' },
    ],
    rack_layouts: [{ rack_id: 2, start_unit: 1, descending: false }],
    rack_placements: [
      { rack_id: 2, asset_id: 3, unit: 2, height: 2, face: 'front', full_depth: false },
      { rack_id: 2, asset_id: 4, unit: 2, height: 2, face: 'rear', full_depth: false },
      { rack_id: 2, asset_id: 5, unit: 5.5, height: 1.5, face: 'front', full_depth: true },
      { rack_id: 2, asset_id: 6, unit: null, height: 0, face: null, full_depth: false },
      { rack_id: 2, asset_id: 11, unit: 9, height: 1, face: 'front', full_depth: false },
      { rack_id: 2, asset_id: 12, unit: 4, height: 1, face: 'front', full_depth: false },
      { rack_id: 2, asset_id: 13, unit: 5, height: .5, face: 'front', full_depth: false },
      { rack_id: 2, asset_id: 15, unit: 1, height: 1, face: 'front', full_depth: false },
      { rack_id: 2, asset_id: 16, unit: 10, height: 1, face: 'front', full_depth: false },
    ],
    cables: [], fibers: [], customers: [], services: [], ctos: [], backbone: [],
    ports: [
      ...Array.from({ length: 8 }, (_, i) => ({ id: 10 + i, asset_id: 3, label: `PON ${i + 1}`, kind: 'pon' })),
      ...Array.from({ length: 16 }, (_, i) => ({ id: 20 + i, asset_id: 11, label: `Frente ${i + 1}`, kind: 'optical' })),
      ...Array.from({ length: 24 }, (_, i) => ({ id: 40 + i, asset_id: 12, label: `ETH ${i + 1}`, kind: 'ethernet' })),
      { id: 65, asset_id: 12, label: 'A Uplink', kind: 'optical' },
      { id: 70, asset_id: 4, label: 'PON 1', kind: 'pon' },
    ],
    links: [
      { id: 77, upstream_port_id: 10, downstream_port_id: 20, kind: 'patch', fiber_id: null },
      { id: 78, upstream_port_id: 70, downstream_port_id: 21, kind: 'patch', fiber_id: null },
      { id: 79, upstream_port_id: 65, downstream_port_id: 22, kind: 'patch', fiber_id: null },
    ],
    equipment_templates: [{ id: 20, name: model, kind: 'olt', vendor, model, has_image: true },
      { id: 21, kind: 'equipment', vendor: 'Huawei', model: 'Switch Huawei CloudEngine S6730-H24X6C 100GB', has_image: false }], cable_templates: [],
  };
  // NetBox devices often share the POP coordinates. The house must still open the POP.
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/inventory/catalog/equipment/20/image', route => route.fulfill({
    contentType: 'image/png',
    // Original synthetic image used to exercise the catalogue photo slot.
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAPAAAAAqCAIAAAACkkGMAAABhUlEQVR42u3WPU4CURDAcWo7GysrO28giOAusB98eAIbOistPYJnMJTScQcOYW3lSXyJyWZ8Tze7kei82X/yJyELU0zmF0Jvs90RmannXuuHx7CLJCNS27doAU2AJooRdD/JiNTWHnSaE6kN0ARoIjOgB2n+U9v9zlXzBUb+ZaRTHRI0UYSgJwWR2gDdrY5OTl23d/euz/dV8T78FejLSUHxZhK0XBDQgAb0147Pzpv09PxSxcgfjAC6Gehp6QU1paCDS7lsghYLtgY9nJZeUNM5El5qaBS0XBDQgAY0oAENaKgBWgXo17d3+dnVbO4FNZ0j4aVcJkHLBaXVim7dLzSgAR0L6EZ/OQANaEBDDdBaQY9mcy+o6RwJLzUyClou2B50tvCCmlLQwaVcNkGLBQENaEADGtBmQI+zhRfUdI6ElxobBS0XPABoiihAB6DzJcWbTdBiQUADutugr/MlkdoATYAmsgO6WBGprTXopFgRqQ3QBGgiQBNpBJ2WN0RqqwNNZKYPTHZTWE2T3eoAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 17 }), point);
  await expect.poll(() => page.evaluate(point => {
    const map = (window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(point), { layers: ['noc-pop-site', 'noc-marker'] })[0]?.properties.name === 'POP-RACK-FICTICIO';
  }, point)).toBe(true);
  await map.locator('canvas').click();
  const elevation = page.getByRole('region', { name: 'Elevação do rack NetBox' });
  await expect(elevation.getByRole('button', { name: 'Rack 3D' })).toHaveAttribute('aria-pressed', 'true');
  const rotation = elevation.getByRole('slider', { name: 'Girar rack' });
  await rotation.focus();
  await rotation.press('End');
  await expect(rotation).toHaveValue('38');
  await elevation.locator('.rack-cabinet-stage').screenshot({ path: testInfo.outputPath('rack-3d.png') });
  await elevation.getByRole('button', { name: 'Elevação 2D' }).click();
  await expect(rotation).toHaveCount(0);
  const front = elevation.getByRole('region', { name: 'Vista frontal do rack' });
  const card = front.getByRole('button', { name: 'OLT-FRENTE · NetBox · U2 · 2U' });
  await expect(card).toBeVisible();
  await expect(front).toContainText('10 U · 2 U livres');
  const importedSwitch = front.getByRole('button', {name: 'SW-IMPORTADO · NetBox · U1 · 1U'});
  await expect(importedSwitch.locator('img[data-network-panel="S6730-H24X6C"]')).toHaveJSProperty('naturalWidth', 1200);
  const importedOlt = front.getByRole('button', {name: 'OLT-IMPORTADA · NetBox · U10 · 1U'});
  await expect(importedOlt.locator('img[data-olt-panel="Fiberlink 30028"]')).toHaveJSProperty('naturalWidth', 1000);
  await expect(importedSwitch.locator('[data-cabinet-socket]')).toHaveCount(0);
  await expect(front.locator('.rack-cabinet-empty span')).toHaveCount(10);
  const frontCord = front.locator('.rack-cabinet-bays > svg [data-cabinet-cord="77"]');
  await expect(frontCord).toHaveCount(1);
  await expect(front.locator('.rack-cabinet-organizer svg')).toHaveCount(0);
  // Both endpoints use labeled schematic anchors, including on the photo.
  await expect(frontCord.locator('..').locator('circle')).toHaveCount(2);
  const connectorOffset = await frontCord.locator('..').locator('circle').last().evaluate(node => {
    const circle = node.getBoundingClientRect();
    const port = document.querySelector('[data-cabinet-socket="20"]')!.getBoundingClientRect();
    return Math.abs(circle.x + circle.width / 2 - port.x - port.width / 2) +
      Math.abs(circle.y + circle.height / 2 - port.y - port.height / 2);
  });
  expect(connectorOffset).toBeLessThan(3);
  await expect(front.locator('.rack-cabinet-bays [data-cabinet-cord="79"]').locator('..').locator('circle')).toHaveCount(2);
  await expect(front.locator('[data-cabinet-cord="78"]')).toHaveCount(0);
  await expect(front.getByRole('button', { name: 'MOD-01 · NetBox · U5 · 0,5U' })).toBeVisible();
  await expect(card.locator('img')).toHaveJSProperty('naturalWidth', 240);
  await expect(card.locator('img')).toHaveAttribute('src', '/api/v1/inventory/catalog/equipment/20/image');
  const bounds = await card.boundingBox();
  expect(bounds?.height).toBe(68);
  await expect(front.getByRole('button', { name: /OLT-TRAS/ })).toHaveCount(0);
  await expect(elevation.getByRole('button', { name: 'ROTEADOR-0U · 0U' })).toBeVisible();
  await elevation.locator('.rack-cabinet-stage').screenshot({ path: testInfo.outputPath('frente-netbox.png') });
  await elevation.getByRole('checkbox', { name: 'Mostrar ligações' }).uncheck();
  await expect(front.locator('[data-cabinet-cord]')).toHaveCount(0);
  await elevation.getByRole('checkbox', { name: 'Mostrar ligações' }).check();
  await elevation.getByRole('button', { name: 'Fechar porta do rack' }).click();
  await expect(front.locator('.rack-cabinet-door-mesh')).toBeVisible();
  await expect(card).toHaveCount(0);
  await elevation.getByRole('button', { name: 'Abrir porta do rack' }).click();
  await expect(card).toBeVisible();
  await expect(frontCord).toHaveCount(1);

  await elevation.getByRole('button', { name: 'Traseira', exact: true }).click();
  const rear = elevation.getByRole('region', { name: 'Vista traseira do rack' });
  const rearOlt = rear.getByRole('button', { name: 'OLT-TRAS · NetBox · U2 · 2U' });
  await expect(rearOlt).toBeVisible();
  await expect(rearOlt.locator('img')).toHaveCount(0);
  await expect(rear.locator('[data-cabinet-cord]')).toHaveCount(0);
  await expect(rear.getByRole('button', { name: 'SERVIDOR · Ocupado pela outra face · U5,5 · 1,5U' })).toBeVisible();
  await expect(rear.getByRole('button', { name: /OLT-FRENTE/ })).toHaveCount(0);
  await elevation.locator('.rack-cabinet-stage').screenshot({ path: testInfo.outputPath('traseira-netbox.png') });

  await page.getByRole('button', { name: /^RK-LOCAL/ }).first().click();
  const local = page.getByRole('region', { name: 'Elevação do rack local' });
  await expect(local.getByRole('button', { name: 'Rack 3D' })).toHaveAttribute('aria-pressed', 'true');
  const localSwitch = local.getByRole('button', { name: 'SW-LOCAL · Local · U3 · 1U' });
  await expect(localSwitch).toBeVisible();
  await local.getByRole('button', { name: 'Elevação 2D' }).click();
  const localOlt = local.getByRole('button', { name: 'OLT-MULTIU-LOCAL · Local · U4 · 6U' });
  await expect(localOlt).toBeVisible();
  expect((await localOlt.boundingBox())?.height).toBe(204);
  const geometry = await localOlt.evaluate(button => ({
    bay: (button.parentElement as HTMLElement).clientWidth,
    u: button.getBoundingClientRect().height/6,
    imgWidth: button.querySelector('img')?.getBoundingClientRect().width,
    deviceWidth: button.getBoundingClientRect().width,
  }));
  expect(geometry.bay/geometry.u).toBeCloseTo(482.6/44.45, 1);
  expect(geometry.imgWidth!/geometry.deviceWidth).toBeGreaterThan(.98);
  await page.mouse.move(0,0);
  await expect(localOlt.locator('.rack-cabinet-device-label')).toHaveCSS('opacity','0');

  const painted = localOlt.locator('img[data-olt-panel="MA5800-X7"]');
  await expect(painted).toBeVisible();
  await expect(painted).toHaveJSProperty('naturalWidth', 1000);
  await expect(painted).toHaveJSProperty('naturalHeight', 552);
  await expect(localOlt.locator('[data-cabinet-socket]')).toHaveCount(0);

  await expect(local).toContainText('9 U · 0 U livres');
  await local.locator('.rack-cabinet-stage').screenshot({ path: testInfo.outputPath('olt-multi-u.png') });
  await local.getByRole('button', { name: 'Rack 3D' }).click();
  await local.locator('.rack-cabinet-stage').screenshot({ path: testInfo.outputPath('olt-realistic-rack-3d.png') });

  await expect(local.getByRole('button', { name: /^OLT-LOCAL ·/ }).locator('img'))
    .toHaveAttribute('src', '/api/v1/inventory/catalog/equipment/20/image');
  await expect(local.getByRole('button', { name: /^OLT-VARIANTE ·/ }).locator('img')).toHaveCount(0);
  await localSwitch.click();
  await page.screenshot({ path: testInfo.outputPath('rack-local-3d.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(local.getByRole('slider', { name: 'Girar rack' })).toBeVisible();
  await expect(localSwitch).toBeVisible();
  await local.getByRole('button', { name: 'Elevação 2D' }).click();
  const phoneScale = await localOlt.evaluate(button => ({
    bay: (button.parentElement as HTMLElement).clientWidth,
    u: button.getBoundingClientRect().height/6,
  }));
  expect(phoneScale.bay/phoneScale.u).toBeCloseTo(482.6/44.45,1);
  expect(phoneScale.u).toBeLessThan(34);
  await page.getByRole('button', { name: 'Portas', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Portas de SW-LOCAL' })).toBeVisible();
  await page.getByRole('button', { name: 'Integrações', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Ambiente do POP POP-RACK-FICTICIO' })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Central de integrações' })).toBeVisible();

});

test('monta um gabinete de 18U com OLTs de diversos tamanhos e imagens de ponta a ponta', async ({page}, testInfo) => {
  await page.setViewportSize({width:1280,height:1400});
  const point=[-46.64,-23.55];
  const record={name:'',notes:'',site_id:1,geometry:{type:'Point',coordinates:point},mount_id:2,
    template_id:null,serial_number:null,capacity:null,slot_count:null};
  const make=(id:number, code:string, kind:string, slot:number, rack_height_u:number, vendor?:string, model?:string)=>({
    ...record,id,code,kind,slot,rack_height_u,vendor:vendor??null,model:model??null});
  const inventory={
    sites:[{...record,id:1,code:'POP-LAB',name:'POP de teste'}],
    assets:[
      {...record,id:2,kind:'rack',code:'RACK-LAB-18U',capacity:18,slot_count:18,mount_id:null},
      make(3,'OLT-X7','olt',10,6,'Huawei','MA5800-X7'),
      make(4,'OLT-ZTE','olt',7,2,'ZTE','ZXA10 C620'),
      make(5,'OLT-PARKS','olt',6,1,'Parks','Fiberlink 30028'),
      make(6,'OLT-TP','olt',5,1,'TP-Link','DS-P7001-08'),
      make(7,'DIO-24F','dio',4,1),
      make(8,'SW-DISTRIB','switch',3,1,'Huawei','S6730-H48X6C'),
      make(10,'SW-AGREG','switch',9,1,'Huawei','S6720-30C-EI-24S-AC'),
      make(11,'CCR-CORE','router',2,1,'MikroTik','CCR2116-12G-4S+'),
      make(12,'CCR-EDGE','router',1,1,'MikroTik','CCR2216-1G-12XS-2XQ'),
      make(13,'SW-CORE','switch',18,1,'Huawei','S6730-H24X6C'),
      make(9,'OLT-X2','olt',16,2,'Huawei','MA5800-X2'),
    ],
    equipment_templates:[],cable_templates:[],cables:[],fibers:[],customers:[],services:[],links:[],ctos:[],backbone:[],
    ports:[
      ...Array.from({length:24},(_,i)=>({id:100+i,asset_id:7,label:'F'+(i+1),kind:'optical'})),
      ...Array.from({length:24},(_,i)=>({id:200+i,asset_id:8,label:'ETH'+(i+1),kind:'ethernet'})),
    ],
  };
  await page.route('**/api/v1/inventory', r=>r.fulfill({json:inventory}));
  await page.routeWebSocket('**/api/v1/noc/stream',s=>s.close());
  await page.goto('/');
  await page.getByRole('switch',{name:'Agrupar marcadores'}).uncheck();
  const map=page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy','false');
  await page.evaluate(point=>(window as any).__soulMap.jumpTo({center:point,zoom:17}),point);
  await expect.poll(()=>page.evaluate(point=>{
    const map=(window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(point),{layers:['noc-pop-site','noc-marker']})[0]?.properties.name;
  },point)).toBe('POP-LAB');
  await map.locator('canvas').click();
  const rack=page.getByRole('region',{name:'Elevação do rack local'});
  await expect(rack).toBeVisible();
  for (const model of ['MA5800-X7','ZXA10 C620','Fiberlink 30028','DS-P7001-08','MA5800-X2']) {
    await expect(rack.locator('img[data-olt-panel="'+model+'"]')).toHaveJSProperty('naturalWidth',1000);
  }
  for (const model of ['S6730-H48X6C','S6720-30C-EI-24S-AC','CCR2116-12G-4S+','CCR2216-1G-12XS-2XQ','S6730-H24X6C']) {
    const img=rack.locator('img[data-network-panel="'+model+'"]');
    await expect(img).toHaveJSProperty('naturalWidth',1200);
    await expect(img).toHaveAttribute('data-panel-origin','community');
  }
  await expect(rack).toContainText('18 U · 0 U livres');
  await page.mouse.move(0,0);
  await rack.locator('.rack-cabinet-stage').screenshot({path:testInfo.outputPath('rack-huawei-mikrotik-18u.png')});
  await rack.getByRole('button',{name:'Elevação 2D'}).click();
  await rack.locator('.rack-cabinet-stage').screenshot({path:testInfo.outputPath('rack-huawei-mikrotik-frente-18u.png')});
});

test('mostra seis racks do mesmo POP, inclui vazios e abre o equipamento no rack correto', async ({page}) => {
  const geometry = {type:'Point',coordinates:[-46.64,-23.55]};
  const base = {name:'',notes:'',site_id:1,geometry,mount_id:null,slot:null};
  const racks = Array.from({length:6}, (_, i) => ({
    ...base,id:i+10,kind:'rack',code:`RK-SALA-${i+1}`,name:'Rack 01',capacity:12,slot_count:12,
  }));
  await page.route('**/api/v1/inventory',route=>route.fulfill({json:{
    sites:[{...base,id:1,code:'POP-SEIS-RACKS'}], assets:[...racks,
      {...racks[0],site_id:2,id:90,code:'OUTRO-POP'},
      {...base,id:20,kind:'switch',code:'SW-RACK-6'}],
    rack_layouts:racks.map(rack=>({rack_id:rack.id,start_unit:1,descending:false})),
    rack_placements:[{rack_id:15,asset_id:20,unit:7,height:1,face:'front',full_depth:true}],
    ports:[],links:[],fibers:[],cables:[],customers:[],services:[],backbone:[],ctos:[],equipment_templates:[],cable_templates:[],
  }}));
  await page.routeWebSocket('**/api/v1/noc/stream',socket=>socket.close());
  await page.goto('/');
  await page.getByRole('textbox',{name:'Buscar endereço ou ativo'}).fill('POP-SEIS-RACKS');
  await page.getByRole('button',{name:/^POP-SEIS-RACKS/}).click();
  await page.getByRole('button',{name:'Abrir ambiente do POP'}).click();
  const list=page.getByRole('group',{name:'Racks do POP'});
  const select=page.getByLabel('Selecionar rack · 6 no POP');
  await expect(list.getByRole('button')).toHaveCount(6);
  await expect(select.locator('option')).toHaveCount(6);
  await expect(select).not.toContainText('OUTRO-POP');
  for (const rack of racks) {
    await select.selectOption(String(rack.id));
    await expect(page.getByRole('heading',{name:rack.code,exact:true})).toBeVisible();
    await expect(list.getByRole('button',{name:new RegExp(rack.code)})).toHaveAttribute('aria-pressed','true');
  }
  const elevation=page.getByRole('region',{name:'Elevação do rack NetBox'});
  await expect(elevation.locator('[data-rack-device-id="20"]')).toBeVisible();
  await list.getByRole('button',{name:/RK-SALA-5/}).click();
  await expect(elevation.locator('[data-rack-device-id="20"]')).toHaveCount(0);
  await expect(select).toHaveValue('14');
  await page.setViewportSize({width:435,height:900});
  await expect(select).toBeVisible();
  await select.selectOption('15');
  await expect(elevation.locator('[data-rack-device-id="20"]')).toBeVisible();
});
