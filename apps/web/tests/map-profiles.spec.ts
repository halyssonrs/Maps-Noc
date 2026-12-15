import { expect, test } from '@playwright/test';
import { defaultProfile, profileSnapshot } from '../src/mapProfiles';

test('perfis têm camadas próprias, sem compartilhar referências ou pontos de clientes', () => {
  const backbone = defaultProfile('backbone');
  expect(backbone.visible.backbone).toBe(true);
  expect(backbone.visible.cto).toBe(false);
  expect(backbone.traffic).toBe(true);
  expect(defaultProfile('ftth').visible.backbone).toBe(false);
  expect(defaultProfile('ftth').visible.pole).toBe(true);
  for (const kind of ['manual','noc','ftth','engineering','backbone'] as const) expect(defaultProfile(kind).visible.customer).toBe(false);
  const copy = profileSnapshot(backbone); copy.gis.site='2'; copy.visible.backbone=false;
  expect(backbone.gis.site).toBe(''); expect(backbone.visible.backbone).toBe(true);
});

test('troca perfis e restaura filtros e camadas de cada visão, preserva opção manual', async ({ page }) => {
  const inventory = {sites:[{id:1,code:'POP-TESTE',name:'Laboratório',geometry:{type:'Point',coordinates:[-38,-4]}}],
    assets:[],ports:[],cables:[],fibers:[],links:[],ctos:[],customers:[],services:[],
    equipment_templates:[],cable_templates:[],backbone:[]};
  await page.route('**/api/v1/inventory', r=>r.fulfill({json:inventory}));
  await page.route('**/api/v1/monitoring/status', r=>r.fulfill({status:503,json:{}}));
  await page.routeWebSocket('**/api/v1/noc/stream', socket=>socket.close());
  await page.goto('/');
  const select = page.getByLabel('Perfil do mapa');
  await expect(select).toHaveValue('manual');
  await page.getByRole('switch',{name:'Clientes',exact:true}).check();
  await page.getByLabel('POP no mapa').selectOption('1');
  await select.selectOption('backbone');
  await expect(page.getByRole('switch',{name:'CTOs',exact:true})).not.toBeChecked();
  await expect(page.getByRole('switch',{name:'Clientes',exact:true})).toBeDisabled();
  await expect(page.getByRole('switch',{name:'Animar tráfego do backbone'})).toBeChecked();
  await page.getByRole('switch',{name:'Equipamentos do POP'}).uncheck();
  await select.selectOption('ftth');
  await expect(page.getByRole('switch',{name:'Postes',exact:true})).toBeChecked();
  await expect(page.getByRole('switch',{name:'Backbone',exact:true})).not.toBeChecked();
  if (process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({ path: process.env.SOUL_VISUAL_SCREENSHOTS + '/perfil-ftth.png' });
  await select.selectOption('backbone');
  await expect(page.getByRole('switch',{name:'Equipamentos do POP'})).not.toBeChecked();
  await select.selectOption('manual');
  await expect(page.getByRole('switch',{name:'Clientes',exact:true})).toBeChecked();
  await expect(page.getByLabel('POP no mapa')).toHaveValue('1');
  await page.getByRole('button',{name:'Desenhar rota',exact:true}).click();
  await expect(select).toBeDisabled();
});
