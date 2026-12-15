import { expect, test } from '@playwright/test';
import { auxiliaryPanelCatalog, findAuxiliaryPanel } from '../src/auxiliaryPanelCatalog';
import { auxiliaryPanelImage } from '../src/auxiliaryPanelImage';
import { createEquipmentPhotoLookup } from '../src/EquipmentPhoto';
import type { Asset, EquipmentTemplate } from '../src/inventory';

test('resolve somente identidades aprovadas, inclusive textos com codificação de console', () => {
  const lookup = createEquipmentPhotoLookup([]);
  for (const p of auxiliaryPanelCatalog) {
    for (const model of [p.model, ...(p.aliases ?? [])]) {
      const asset = {kind: p.kinds[0], vendor: p.vendor, model} as Asset;
      expect(lookup(asset)?.auxiliaryPanel).toBe(p);
      expect(lookup({...asset, model: new TextDecoder('windows-1252').decode(new TextEncoder().encode(model))})?.auxiliaryPanel).toBe(p);
      expect(lookup({...asset, model: model+' V2'})).toBeUndefined();
      expect(lookup({...asset, vendor: 'Fabricante diferente'})).toBeUndefined();
      expect(lookup({...asset, kind: 'olt'})).toBeUndefined();
    }
    expect(auxiliaryPanelImage(p)).toMatch(/^data:image\/svg\+xml/);
  }
  expect(lookup({kind:'router', vendor:"TP'LINK", model: 'Roteador Wireless Tp-Link Tl-Wr820N 300Mbps'} as Asset)?.auxiliaryPanel?.model).toBe('TL-WR820N');
  const rb = lookup({kind:'router', vendor:'MikroTik', model:'Router board 750 GR3'} as Asset);
  expect(rb?.networkPanel?.file).toBe('mikrotik-hex.webp');
  expect(lookup({kind:'router', vendor:'MikroTik', model:'Router board 750'} as Asset)).toBeUndefined();
  expect(findAuxiliaryPanel({kind:'equipment', vendor:'Huawei', model:'ETP4890-A2'})).toBeUndefined();
});

test('preserva foto cadastrada e não propaga fotos de famílias indefinidas', () => {
  const p = auxiliaryPanelCatalog.find(p=>p.face==='converter')!;
  const template = { id:40, kind:'equipment', vendor:p.vendor, model:p.model, has_image:true } as EquipmentTemplate;
  const unit = {kind:'equipment', vendor:p.vendor, model:p.aliases![0], template_id:null} as Asset;
  expect(createEquipmentPhotoLookup([template])(unit)?.id).toBe(40);
  expect(createEquipmentPhotoLookup([template])({...unit,template_id:40})?.has_image).toBe(true);
  const dio = { id:42, kind:'odf', vendor:'Fibracem', model:'DIO 36 FO', has_image:true } as EquipmentTemplate;
  const unresolved = { kind:'odf', vendor:'Fibracem', model:'DIO 36FO', template_id:null } as Asset;
  expect(createEquipmentPhotoLookup([dio])(unresolved)?.has_image).toBeUndefined();
  expect(createEquipmentPhotoLookup([dio])(unresolved)?.auxiliaryPanel?.familyOnly).toBe(true);
});

test('renderiza todas as referências no rack importado sem criar portas ou posições', async ({page}, testInfo) => {
  const point=[-46.64,-23.55];
  const base={site_id:1, name:'', notes:'', geometry:{type:'Point',coordinates:point}, mount_id:null, slot:null, template_id:null};
  const fixtures=auxiliaryPanelCatalog.map((p,i)=>({...base,id:10+i,code:'VISUAL-'+i,kind:p.kinds[0],vendor:p.vendor,model:p.aliases?.at(-1)??p.model}));
  const rb={...base,id:30,code:'ROUTER-REF',kind:'router',vendor:'MikroTik',model:'Router board 750 GR3'};
  const unknown={...base,id:31,code:'DESCONHECIDO',kind:'router',vendor:'Fabricante de teste',model:'Modelo inexistente'};
  const assets=[...fixtures,rb,unknown];
  let unit=1;
  const rack_placements=assets.map(a=>{
    const height=a.model.includes('ETP4890')?2:1;
    const placement={rack_id:2,asset_id:a.id,unit,height,face:'front',full_depth:false};
    unit+=height; return placement;
  });
  const units=unit-1;
  await page.route('**/api/v1/inventory', route=>route.fulfill({json:{
    sites:[{...base,id:1,code:'POP-TESTE-VISUAL',name:'POP fictício'}],
    assets:[{...base,id:2,kind:'rack',code:'RACK-REF',capacity:units,slot_count:units},...assets],
    rack_layouts:[{rack_id:2,start_unit:1,descending:false}],rack_placements,
    cables:[],fibers:[],customers:[],services:[],ctos:[],backbone:[],ports:[],links:[],equipment_templates:[],cable_templates:[],
  }}));
  await page.routeWebSocket('**/api/v1/noc/stream',socket=>socket.close());
  await page.goto('/');
  await page.getByRole('switch',{name:'Agrupar marcadores'}).uncheck();
  const map=page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy','false');
  await page.evaluate(point=>(window as any).__soulMap.jumpTo({center:point,zoom:17}),point);
  await expect.poll(()=>page.evaluate(point=>{
    const map=(window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(point),{layers:['noc-pop-site','noc-marker']})[0]?.properties.name==='POP-TESTE-VISUAL';
  },point)).toBe(true);
  await map.locator('canvas').click();
  const elevation=page.getByRole('region',{name:'Elevação do rack NetBox'});
  await elevation.getByRole('button',{name:'Elevação 2D'}).click();
  const rack=elevation.getByRole('region',{name:'Vista frontal do rack'});
  for(const p of auxiliaryPanelCatalog){
    const picture=rack.locator(`img[data-auxiliary-panel="${p.model}"]`);
    await picture.scrollIntoViewIfNeeded();
    await expect(picture).toHaveJSProperty('complete',true);
    await expect.poll(()=>picture.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBeGreaterThan(100);
    await expect(picture).toHaveAttribute('data-panel-origin','illustration');
  }
  await expect(rack.locator('img[data-network-panel="hEX"]')).toHaveAttribute('src',/mikrotik-hex.webp/);
  await expect(rack.getByRole('button',{name:/DESCONHECIDO/}).locator('img')).toHaveCount(0);
  await expect(rack.locator('[data-cabinet-socket]')).toHaveCount(0);
  await expect(rack.locator('.rack-cabinet-device')).toHaveCount(assets.length);
  await rack.screenshot({path:testInfo.outputPath('rack-referencias.png')});
});
