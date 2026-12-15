import { expect, test } from '@playwright/test';
import { readFileSync,existsSync } from 'node:fs';
import { findNetworkPanel, networkPanelCatalog, networkPanelSource } from '../src/networkPanelCatalog';
import { networkPanelImage } from '../src/networkPanelImage';
import { createEquipmentPhotoLookup } from '../src/EquipmentPhoto';
import type { Asset, EquipmentTemplate } from '../src/inventory';

test('modelos têm referências exatas e os 24 arquivos comunitários têm licença e origem',()=>{
  const manifest=JSON.parse(readFileSync('../../docs/third-party/network-front-images.json','utf8'));
  expect(manifest.license).toBe('CC0-1.0');
  const photos=networkPanelCatalog.filter(p=>p.file);
  expect(photos).toHaveLength(24);
  expect(networkPanelCatalog.length).toBeGreaterThanOrEqual(40);
  for(const profile of networkPanelCatalog){
    expect(findNetworkPanel(profile)).toBe(profile);
    expect(profile.reference).toMatch(/^https:\/\//);
    if(profile.file){
      expect(existsSync('public/equipment-panels/network/'+profile.file)).toBeTruthy();
      expect(manifest.images.some((x:any)=>x.file===profile.file&&x.source===profile.communityPath)).toBeTruthy();
      expect(networkPanelSource(profile)).toContain(manifest.commit);
    }else{
      const svg=decodeURIComponent(networkPanelImage(profile).split(',')[1]);
      expect(svg).toContain(profile.model);
      expect(svg).not.toMatch(/<script|<image|<foreignObject|NaN|Infinity/);
    }
  }
});
test('modelos NetBox e aliases corretos sem confundir variantes',()=>{
  const asset={kind:'switch',vendor:'Huawei',model:'CloudEngine S6730-H48X6C',template_id:null} as Asset;
  expect(createEquipmentPhotoLookup([])(asset)?.networkPanel?.model).toBe('S6730-H48X6C');
  expect(findNetworkPanel({kind:'router',vendor:'MikroTik',model:'CCR2116-12G-4S-Plus'})?.model).toBe('CCR2116-12G-4S+');
  expect(findNetworkPanel({kind:'router',vendor:'MikroTik',model:'RB760iGS'})?.model).toBe('hEX S');
  expect(findNetworkPanel({kind:'switch',vendor:'Huawei',model:'S6730'})).toBeUndefined();
  expect(findNetworkPanel({kind:'router',vendor:'MikroTik',model:'CCR1036'})).toBeUndefined();
  expect(findNetworkPanel({...asset,kind:'olt'})).toBeUndefined();
  const custom={id:15,kind:'switch',vendor:'Huawei',model:'CloudEngine S6730-H48X6C',has_image:true} as EquipmentTemplate;
  expect(createEquipmentPhotoLookup([custom])(asset)?.has_image).toBe(true);
});
test('reutiliza fotos por identidade visual exata em modelos e papéis importados',()=>{
  const asset={kind:'equipment',vendor:'Huawei',model:'Huawei CloudEngine S6730-H48X6C',template_id:41} as Asset;
  const imported={id:41,kind:'equipment',vendor:asset.vendor,model:asset.model,has_image:false} as EquipmentTemplate;
  const own={id:40,kind:'switch',vendor:'Huawei',model:'S6730-H48X6C',has_image:true} as EquipmentTemplate;
  const lookup=createEquipmentPhotoLookup([imported,own]);
  expect(lookup(asset)?.networkPanel?.model).toBe('S6730-H48X6C');
  expect(lookup(asset)?.id).toBe(40);
  expect(lookup({...asset, model:'S6730'})).toBeUndefined();
  expect(lookup({...asset, model:'S6730-H48X6C-REV3'})).toBeUndefined();
  expect(lookup({...asset, vendor:'Outro fabricante'})).toBeUndefined();
  expect(lookup({...asset, kind:'server', template_id:null})).toBeUndefined();
  expect(createEquipmentPhotoLookup([imported,own,{...own,id:42}])(asset)?.has_image).toBeUndefined();
  expect(createEquipmentPhotoLookup([{...imported,has_image:true},own])(asset)?.id).toBe(41);
  expect(createEquipmentPhotoLookup([])({...asset,vendor:'MikroTik',model:'MikroTik CCR2116-12G-4S-Plus'})?.networkPanel?.model).toBe('CCR2116-12G-4S+');
  expect(createEquipmentPhotoLookup([])({...asset,vendor:'Huawei',model:'OLT Huawei MA5800-X7'})?.panel?.model).toBe('MA5800-X7');
});

test('o mesmo S6730-H24X6C recebe a mesma foto com a descrição NetBox confirmada',()=>{
  const a={kind:'switch',vendor:'Huawei',model:'S6730-H24X6C',template_id:null} as Asset;
  const b={...a,model:'Switch Huawei CloudEngine S6730-H24X6C 100GB'};
  const lookup=createEquipmentPhotoLookup([]);
  expect(lookup(a)?.networkPanel?.file).toBe('huawei-s6730-h24x6c.webp');
  expect(lookup(b)?.networkPanel).toBe(lookup(a)?.networkPanel);
  expect(lookup({...b,model:'Switch Huawei CloudEngine S6730-H24X6C-V2 100GB'})).toBeUndefined();
  expect(lookup({...b,vendor:'Outro fabricante'})).toBeUndefined();
  expect(lookup({...b,model:'Switch Huawei CloudEngine S6730-H24X6C 100GB variante'})).toBeUndefined();
});

test('todas as imagens de referência carregam localmente no navegador',async({page})=>{
  await page.goto('/');
  const list=networkPanelCatalog.map(p=>p.file?'/equipment-panels/network/'+p.file:networkPanelImage(p));
  const sizes=await page.evaluate(async sources=>Promise.all(sources.map(async src=>{
    const i=new Image();i.src=src;await i.decode();return [i.naturalWidth,i.naturalHeight];
  })),list);
  expect(sizes.every(([w,h])=>w>100&&h>0)).toBeTruthy();
});
