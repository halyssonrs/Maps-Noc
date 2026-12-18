import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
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

test('reconhece os modelos enviados sem trocar variantes do NetBox por aproximação', () => {
  const lookup = createEquipmentPhotoLookup([]);
  const cases = [
    ['DURACELL','BATERIA DURACELL TE86 12V 86AH ESTACIONÃRIA','12TE86'],
    ['Freedom','Baterias Freedom DF200','Bateria estacionária'],
    ['ZTE/ Multilaser','bateria zte zxesm r311','ZXESM R311'],
    ['MikroTik','CCR1036-8G-2S+','CCR1036-8G-2S+'],
    ['Huawei','Roteador Huawei Ne8000 M4 Dc','NetEngine 8000 M4 DC'],
    ['Huawei','S6730-H48X6C','S6730-H48X6C'],
    ['Fibracem','Distribuidor Ãptico DIO FIT AC 144FO SC/APC - 6U','DIO FIT AC 144 FO'],
    ['Rosenberger','DIO 72fo Office Double','DIO Office Double 72 FO'],
    ['Fibracem','DIO Balanceado','DIO balanceado'],
    ['Fibracem','DIO 12fo','DIO 12 FO'],
    ['Huawei','DPD63-8-8 DC PDB','DPD63-8-8'],
    ['INTELBRAS','DVR INTELBRAS MHDX','DVR MHDX'],
    ['Huawei','OptiXtrans E9600 DWDM Huawei Telecom Equipment OptiXtrans E9605','OptiXtrans E9605'],
    ['JFA','Equalizador E Balanceador De Baterias Solar Off Grid Jfa','Equalizador de baterias'],
    ['Huawei','Fonte Retificadora Redundante Huawei','Fonte retificadora redundante'],
    ['Delta','SR100A -48V','SR100A -48V'],
    ['MikroTik','CCR1036-12G-4S','CCR1036-12G-4S'],
    ['PADTEC','LightPAd i6400G','LightPad i6400G'],
    ['Huawei','OLT Huawei Smart Ax MA5608t','MA5608T'],
    ['Huawei','NE8000 M8 DC','NetEngine 8000 M8 DC'],
    ['PADTEC','Mux/Demux','Mux/Demux'],
    ['Huawei','NE20E-S2F CC','NE20E-S2F'],
    ['Delta','Nobreak Delta RT 6 kVA/6kW de 220V MonofÃ¡sico -','RT 6 kVA'],
    ['Delta','nobreak delta rt 3ka','RT 3 kVA'],
    ['Huawei','OLT Huawei MA5800 â X15','MA5800-X15'],
    ['Rosenberger','Organizador de cabo','Organizador de cabo'],
    ['Fibracem','Gaveta Reserva TÃ©cnica/acomodaÃ§ao De CordÃ£o Fibracem','Gaveta para acomodação de cordões'],
    ['Volt','Patch Panel Volt Poe 12 Portas Gigabit Ethernet 12v AtÃ© 48v','Patch Panel PoE 12 Gigabit'],
    ['FAG','PATCH PANEL FAG 12 PORTAS','Patch Panel 12 Portas'],
    ['Outros','QDCC 200A','QDCC 200A'],
    ['Dell','PowerEdge R440','PowerEdge R440'],
    ['Dell','Dell Poweredge R740 Servidor 2,1 Ghz 16 GB Rack (2u) Intel Xeon 750 W DDR4-SDRAM','PowerEdge R740'],
    ['Dell','PowerEdge R660xs','PowerEdge R660xs'],
    ['Dell','PowerEdge R540','PowerEdge R540'],
    ['Dell','Servidor Dell PowerEdge R440 - Intel Xeon 4110 Silver Octacore, 1024GB DDR4, 8 Baias de 2,5 - 2 SSDs','PowerEdge R440'],
    ['Dell','PowerEdge R240','PowerEdge R240'],
    ['GrandStream','Switch GerenciÃ¡vel Grandstream Layer, 2 Portas Plus + POE 40Gbps, 16 Portas, preto - GWN7802P','GWN7802P'],
    ['GrandStream','GWN7802P','GWN7802P'],
    ['MikroTik','CRS226-24G-2S+RM','CRS226-24G-2S+RM'],
    ['MikroTik','CRS354-48G-4S+2Q+RM','CRS354-48G-4S+2Q+RM'],
    ['PADTEC','Transponder de 800 Gb/s','Transponder de 800 Gb/s'],
  ];
  for (const [vendor,model,expected] of cases) {
    const visual = lookup({kind:'equipment',vendor,model} as Asset);
    expect((visual?.panel ?? visual?.networkPanel ?? visual?.auxiliaryPanel)?.model,model).toBe(expected);
  }
  expect(lookup({kind:'server',vendor:'Dell',model:'Dell PowerEdge R440'} as Asset)?.auxiliaryPanel?.model).toBe('PowerEdge R440');
  expect(lookup({kind:'equipment',vendor:'Positivo',model:'A10 Thunder CFW BM 6000 v2'} as Asset)).toBeUndefined();
  expect(lookup({kind:'server',vendor:'Dell',model:'PowerEdge R740xd'} as Asset)).toBeUndefined();
  expect(lookup({kind:'switch',vendor:'Grandstream',model:'GWN7802P Pro'} as Asset)).toBeUndefined();
  expect(lookup({kind:'equipment',vendor:'Freedom',model:'DF200'} as Asset)?.auxiliaryPanel?.familyOnly).toBe(true);
});

test('confere a proveniência e os bytes das fotos comunitárias', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../../docs/third-party/auxiliary-front-images.json', import.meta.url), 'utf8'));
  expect(manifest.license).toBe('CC0-1.0');
  const photos = auxiliaryPanelCatalog.filter(p=>p.file);
  expect(photos).toHaveLength(manifest.images.length);
  for (const {file,source,derived_sha256} of manifest.images) {
    expect(photos.find(p=>p.file === file)?.communityPath).toBe(source);
    const bytes = readFileSync(new URL('../public/equipment-panels/auxiliary/'+file,import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(derived_sha256);
  }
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
  const rb={...base,id:1000,code:'ROUTER-REF',kind:'router',vendor:'MikroTik',model:'Router board 750 GR3'};
  const unknown={...base,id:1001,code:'DESCONHECIDO',kind:'router',vendor:'Fabricante de teste',model:'Modelo inexistente'};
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
    await expect(picture).toHaveAttribute('data-panel-origin',p.file ? 'community' : 'illustration');
  }
  await expect(rack.locator('img[data-network-panel="hEX"]')).toHaveAttribute('src',/mikrotik-hex.webp/);
  await expect(rack.getByRole('button',{name:/DESCONHECIDO/}).locator('img')).toHaveCount(0);
  await expect(rack.locator('[data-cabinet-socket]')).toHaveCount(0);
  await expect(rack.locator('.rack-cabinet-device')).toHaveCount(assets.length);
  await rack.screenshot({path:testInfo.outputPath('rack-referencias.png')});
});
