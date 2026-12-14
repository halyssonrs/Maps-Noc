import { expect, test } from '@playwright/test';

const summary = { id: 73, olt_id: 9, pon_ids: [91], manufacturer: 'huawei',
  created_at: '2026-12-12T14:00:00Z', applied_at: null,
  counts: { ready: 1,pending: 1,conflict: 0,invalid: 0,duplicate: 0,existing: 0,applied: 0 } };
const eligible = { row: 2, state: 'ready', detail: 'Serial e caminho óptico coincidem na PON revisada.',
  pon:'0/1/0',slot:1,onu_id:7,serial_mask:'••••0001',asset:{id:101,code:'ONU-LAB'} };
const unresolved = { row: 3, state: 'pending', detail: 'Falta um caminho óptico ativo e inequívoco da entrada da ONU até a PON.',
  pon:'0/1/0',slot:1,onu_id:8,serial_mask:'••••0002' };
const stamp = 'a'.repeat(64);

test('valida o lote de ONUs, revisa pendências e confirma apenas registros prontos', async ({page}, testInfo) => {
  await page.setViewportSize({ width: 430, height: 900 });
  let applied = false;
  let reprocessed = false;
  await page.route('**/api/v1/correlation**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (!url.pathname.includes('onu-imports')) return route.fulfill({json:{rows:[],has_more:false}});
    if (url.pathname.endsWith('/scope')) return route.fulfill({json: url.searchParams.has('olt_id')
      ? {ports:[{id:91,label:'0/1/0'}]} : {olts:[{id:9,code:'OLT-LAB'}]}});
    if (url.pathname.endsWith('onu-imports') && req.method()==='GET') return route.fulfill({json:{items:[]}});
    const review = { ...summary, stamp, total:2, items:[eligible,unresolved] };
    if (url.pathname.endsWith('onu-imports') && req.method()==='POST') {
      expect(req.postDataJSON()).toMatchObject({olt_id:9,pon_ids:[91],manufacturer:'huawei',delimiter:'comma'});
      return route.fulfill({json:review,status:201});
    }
    if (url.searchParams.get('state')==='pending') return route.fulfill({json:{...review,total:1,items:[unresolved]}});
    if (url.pathname.endsWith('/reprocess')) {
      reprocessed = true;
      return route.fulfill({json:review});
    }
    if (url.pathname.endsWith('/apply')) {
      expect(req.postDataJSON()).toEqual({confirmed:true,stamp});
      applied = true;
      return route.fulfill({json:{...review, stamp:null, counts:{...summary.counts,ready:0,applied:1},
        items:[{...eligible,state:'applied'},unresolved]}});
    }
    return route.fulfill({json:review});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Correlação',exact:true}).click();
  await page.getByRole('button',{name:'Importar ONUs',exact:true}).click();
  const panel = page.getByRole('region',{name:'Importação de ONUs em lote'});
  await panel.getByLabel('OLT cadastrada').selectOption('9');
  await panel.getByLabel('0/1/0',{exact:true}).check();
  await panel.getByLabel('Ou cole o relatório sem dados de clientes').fill('serial,slot,pon,onu_id\nTESTE00010001,1,0/1/0,7');
  await panel.getByRole('button',{name:'Gerar prévia de ONUs'}).click();
  const preview = panel.getByRole('region',{name:'Prévia do lote de ONUs'});
  await expect(preview.getByText('Prontas: 1')).toBeVisible();
  await expect(preview.getByText('Pendentes: 1')).toBeVisible();
  await expect(preview.getByRole('button',{name:'Aplicar registros prontos'})).toBeDisabled();
  await preview.getByLabel('Filtrar linhas').selectOption('pending');
  await expect(preview.getByText('Linha 3 · Pendentes')).toBeVisible();
  await expect(preview.getByText('Linha 2 · Prontas')).toHaveCount(0);
  await preview.getByRole('button',{name:'Reprocessar lote'}).click();
  await expect(panel.getByText('Lote reprocessado com o inventário atual.')).toBeVisible();
  expect(reprocessed).toBe(true);
  await preview.getByLabel('Revisei e confirmo',{exact:false}).check();
  await page.screenshot({path:testInfo.outputPath('previa-onu-mobile.png')});
  await preview.getByRole('button',{name:'Aplicar registros prontos'}).click();
  await expect(panel.getByText('1 registros locais adicionados.',{exact:false})).toBeVisible();
  await expect(preview.getByText('Pendentes: 1')).toBeVisible();
  expect(applied).toBe(true);
});
