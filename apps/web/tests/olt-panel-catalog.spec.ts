import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { findOltPanel, oltPanelCatalog } from '../src/oltPanelCatalog';
import { oltPanelImage } from '../src/oltPanelImage';
import { createEquipmentPhotoLookup } from '../src/EquipmentPhoto';
import type { Asset, EquipmentTemplate } from '../src/inventory';

test('todos os 38 modelos da migração têm uma elevação própria e fonte pública', () => {
  const migration = readFileSync('../../infra/db/migrations/039_olt_catalog_rack_height.sql', 'utf8');
  const models = [...migration.matchAll(/^\s+\('([^']+)','([^']+)',(\d+),/gm)];
  expect(models).toHaveLength(38);
  expect(oltPanelCatalog).toHaveLength(38);
  const images = new Set<string>();
  for (const [,vendor,model,units] of models) {
    const panel = findOltPanel({kind:'olt',vendor,model})!;
    expect(panel).toBeDefined();
    expect(panel.units).toBe(Number(units));
    expect(panel.reference).toMatch(/^https:\/\//);
    const source = oltPanelImage(panel);
    expect(source).toMatch(/^data:image\/svg\+xml/);
    const svg = decodeURIComponent(source.split(',')[1]);
    expect(svg).toContain(`height="${panel.units*92}"`);
    expect(svg).toContain(model);
    expect(svg).not.toMatch(/<script|<image|<foreignObject|NaN|Infinity|https?:\/\/(?!www\.w3\.org)/);
    images.add(source);
  }
  expect(images.size).toBe(38);
});
test('reconhece aliases explícitos do NetBox mas não confunde marcas ou versões', () => {
  expect(findOltPanel({kind:'olt',vendor:'zte',model:'C650'})?.model).toBe('ZXA10 C650');
  expect(findOltPanel({kind:'olt',vendor:'Huawei',model:'MA5800 X7'})?.units).toBe(6);
  expect(findOltPanel({kind:'olt',vendor:'Huawei',model:'MA5800-X5'})).toBeUndefined();
  expect(findOltPanel({kind:'switch',vendor:'Huawei',model:'MA5800-X7'})).toBeUndefined();
  expect(findOltPanel({kind:'olt',vendor:'Parks',model:'Fiberlink 30028 variante'})).toBeUndefined();
  const asset = {kind:'olt',vendor:'Huawei',model:'MA5800-X7',template_id:null} as Asset;
  expect(createEquipmentPhotoLookup([])(asset)?.panel?.model).toBe('MA5800-X7');
  const manual = {id:1,kind:'olt',vendor:'Huawei',model:'MA5800-X7',has_image:true} as EquipmentTemplate;
  expect(createEquipmentPhotoLookup([manual])(asset)?.has_image).toBe(true);
  expect(createEquipmentPhotoLookup([manual])({...asset,model:'MA5800-X2'})?.panel?.model).toBe('MA5800-X2');
});
test('os 38 arquivos SVG decodificam na página e permanecem no dispositivo', async ({page}) => {
  await page.goto('about:blank');
  const urls=oltPanelCatalog.map(p=>oltPanelImage(p));
  const decoded=await page.evaluate(async urls=>Promise.all(urls.map(async src=>{
    const img=new Image();img.src=src;
    await img.decode();return [img.naturalWidth,img.naturalHeight];
  })),urls);
  expect(decoded).toEqual(oltPanelCatalog.map(p=>[1000,92*p.units]));
});

test('exibe a referência no catálogo e permite cadastrar a foto real em um modelo existente', async ({page}) => {
  const template = {id:51, kind:'olt', vendor:'Huawei', model:'MA5800-X7', name:'Huawei MA5800-X7', code:'OLT-T51',
    capacity:null, cto_capacity:null, slot_count:null, rack_height_u:6, ports:[], has_image:false};
  const inventory={sites:[], assets:[], ports:[], cables:[], fibers:[], customers:[], services:[], links:[],ctos:[],backbone:[],
    equipment_templates:[template], cable_templates:[]};
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP5sAAAAASUVORK5CYII=', 'base64');
  let body: Record<string,unknown>|undefined;
  await page.route('**/api/v1/inventory', r=>r.fulfill({json:inventory}));
  await page.route('**/api/v1/inventory/equipment-templates/51', async r=>{
    body=r.request().postDataJSON();template.has_image=true;
    await r.fulfill({json:{id:51,code:template.code}});
  });
  await page.route('**/api/v1/inventory/catalog/equipment/51/image', r=>r.fulfill({contentType:'image/png',body:png}));
  await page.routeWebSocket('**/api/v1/noc/stream', s=>s.close());
  await page.goto('/');
  await page.getByRole('button',{name:'Inventário',exact:true}).click();
  const panel=page.getByRole('complementary',{name:'Inventário georreferenciado'});
  await panel.getByRole('button',{name:'Catálogo',exact:true}).click();
  const article=panel.getByRole('article').filter({hasText:'OLT-T51'});
  await expect(article.locator('img[data-olt-panel="MA5800-X7"]')).toBeVisible();
  await expect(article.getByRole('link',{name:'Imagens e ficha do fabricante'})).toHaveAttribute('href', /https:\/\/e\.huawei\.com/);
  await article.getByRole('button',{name:'Editar'}).click();
  const editor=page.getByRole('dialog');
  await editor.getByLabel(/Foto frontal do modelo/).setInputFiles({name:'foto-teste.png',mimeType:'image/png',buffer:png});
  await editor.getByRole('button',{name:'Salvar modelo'}).click();
  await expect(editor).toHaveCount(0);
  expect(body?.image_data).toBe('data:image/png;base64,'+png.toString('base64'));
  await expect(article.locator('img')).toHaveAttribute('src','/api/v1/inventory/catalog/equipment/51/image');
});
