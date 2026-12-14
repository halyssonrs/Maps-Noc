import { expect, test } from '@playwright/test';

test('mostra sincronização, pendências e recarrega o inventário sem F5', async ({page}, testInfo) => {
  let requests = 0;
  let updated = false;
  const date = '2026-01-01T12:00:00Z';
  const result = () => ({
    last_attempt: date, last_success: date, last_update: updated ? '2026-01-01T12:04:00Z' : null,
    state: 'review', scope_count: 1, updated_count: updated ? 1 : 0, pending_count: 1,
    pending: [{type:'connection', id: 99, title: 'Ligação fictícia', state:'remote_changed',
      reason:'Confirme ou reconcilie no inventário; nada foi alterado.'}],
    message: 'Há alterações que exigem revisão.', interval_seconds: 300, stale: false,
  });
  await page.clock.install();
  await page.route('**/api/v1/inventory', route => {
    requests++;
    return route.fulfill({json:{sites:[],assets:[],ports:[],cables:[],fibers:[],customers:[],services:[],ctos:[],backbone:[],links:[],equipment_templates:[],cable_templates:[]}});
  });
  await page.route('**/api/v1/netbox/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/periodic')) return route.fulfill({json: result()});
    if (path.endsWith('/status')) return route.fulfill({json:{configured:true, reachable:true, read_only:true, tls_verified:true}});
    if (path.endsWith('/sites')) return route.fulfill({json:{items:[]}});
    return route.fulfill({json:{}});
  });
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button',{name:'NetBox',exact:true}).click();
  const card = page.getByRole('region',{name:'Sincronização periódica'});
  await expect(card).toContainText('Alterações para revisar');
  await expect(card).toContainText('POPs revisados: 1');
  await card.getByText('Ver pendências do último ciclo').click();
  await expect(card.getByText('Ligação fictícia')).toBeVisible();
  expect(requests).toBeGreaterThanOrEqual(1);
  const before = requests;
  updated = true;
  await page.clock.fastForward(31_000);
  await expect(card).toContainText('Mudanças aplicadas no último ciclo: 1');
  await expect.poll(()=>requests).toBeGreaterThan(before);
  await card.screenshot({path:testInfo.outputPath('sincronizacao.png')});
});
