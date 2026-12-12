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
test('todas as imagens de referência carregam localmente no navegador',async({page})=>{
  await page.goto('/');
  const list=networkPanelCatalog.map(p=>p.file?'/equipment-panels/network/'+p.file:networkPanelImage(p));
  const sizes=await page.evaluate(async sources=>Promise.all(sources.map(async src=>{
    const i=new Image();i.src=src;await i.decode();return [i.naturalWidth,i.naturalHeight];
  })),list);
  expect(sizes.every(([w,h])=>w>100&&h>0)).toBeTruthy();
});
