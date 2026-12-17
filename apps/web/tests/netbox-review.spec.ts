import { expect, test } from '@playwright/test';

const parameters = {
  site_ids: null, include_racks: true, include_device_types: true, include_ips: true,
  include_prefixes: true, include_vlans: true, include_connections: true,
};
const counts = { create: 0, update: 0, skip: 1, conflict: 0 };
const item = {
  object_type: 'interface', netbox_id: 120, action: 'skip', title: 'Uplink de teste',
  detail: 'Porta preservada', local_id: 10, conflicts: [], payload: {}, fields: {},
};

test('revisa as duas referências, filtra divergência e bloqueia aplicação', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 435, height: 900 });
  let apply = 0;
  let filter: string | null = null;
  const review = { counts: { both_changed: 1 }, blocked: true, pending: 0 };
  const row = { ...item, review: { state: 'both_changed', previous_remote: { label: 'UP-ANTIGO' },
    previous_local: { label: 'UP-ANTIGO' }, remote: { label: 'UP-NETBOX' }, local: { label: 'UP-LOCAL' },
    different_fields: ['label'], pending: false } };
  await page.route('**/api/v1/netbox/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/sites')) return route.fulfill({json:{items:[]}});
    if (url.pathname.endsWith('/status')) return route.fulfill({json:{configured:true, reachable:true, read_only:true, tls_verified:true, version:'4.3.4'}});
    if (url.pathname.endsWith('/preview')) return route.fulfill({json:{preview_id:1, token:'synthetic-token', parameters, counts, review, total:1}});
    if (url.pathname.endsWith('/apply')) apply++;
    filter = url.searchParams.get('review_state');
    return route.fulfill({json:{id:1, token:'synthetic-token', parameters, counts, review, total:1, items:[row]}});
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Mostrar menu principal', exact: true }).click();
  await page.getByRole('button', { name: 'NetBox', exact: true }).click();
  await page.getByRole('button', { name: 'Analisar e criar prévia' }).click();
  await expect(page.getByText('Lote bloqueado:', { exact: false })).toBeVisible();
  await page.getByLabel('Filtrar por comparação').selectOption('both_changed');
  await expect.poll(() => filter).toBe('both_changed');
  await page.locator('summary').filter({hasText:'Mudou nos dois'}).click();
  await expect(page.getByText('UP-ANTIGO', { exact:true })).toHaveCount(2);
  await expect(page.getByText('UP-NETBOX', {exact:true})).toBeVisible();
  await expect(page.getByText('UP-LOCAL', {exact:true})).toBeVisible();
  await expect(page.getByRole('button', { name:'Aplicar importação' })).toBeDisabled();
  expect(apply).toBe(0);
  await page.screenshot({ path: testInfo.outputPath('comparacao-netbox.png') });
});

test('registra referência antiga somente com confirmação e escopo vigente', async ({ page }) => {
  let apply = 0;
  const review = { counts: { legacy: 1 }, blocked: false, pending: 1 };
  await page.route('**/api/v1/netbox/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/sites') || path.endsWith('/objects')) return route.fulfill({json:{items:[], total:0}});
    if (path.endsWith('/status')) return route.fulfill({json:{configured:true, reachable:true, read_only:true, tls_verified:true}});
    if (path.endsWith('/preview')) return route.fulfill({json:{preview_id:2, token:'synthetic-token', parameters, counts, review, total:1}});
    if (path.endsWith('/apply')) {
      apply++;
      expect(route.request().postDataJSON()).toEqual({token:'synthetic-token'});
      return route.fulfill({json:{preview_id:2, counts}});
    }
    return route.fulfill({json:{id:2, token:'synthetic-token', parameters, counts, review, total:1, items:[item]}});
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'NetBox', exact: true }).click();
  await page.getByRole('button', { name: 'Analisar e criar prévia' }).click();
  const register = page.getByRole('button', {name:'Registrar referências revisadas'});
  await expect(register).toBeDisabled();
  await page.getByLabel('Li o resumo', { exact:false }).check();
  await expect(register).toBeEnabled();
  await page.getByLabel('Racks', {exact:true}).uncheck();
  await expect(register).toBeDisabled();
  await page.getByLabel('Racks', {exact:true}).check();
  await register.click();
  await expect(page.getByText('Importação aplicada:', {exact:false})).toBeVisible();
  expect(apply).toBe(1);
});

test('bloqueia importação enquanto o POP não tiver coordenadas no NetBox', async ({ page }, testInfo) => {
  let applies = 0;
  const review = { counts: { new: 1 }, blocked: true, location_blocked: true, pending: 0 };
  const row = { ...item, object_type: 'site', title: 'POP SEM LOCALIZAÇÃO', action: 'conflict',
    detail: 'Latitude/longitude obrigatórias no NetBox.', conflicts: ['sem_coordenadas'] };
  const blockedCounts = { create: 0, update: 0, skip: 0, conflict: 1 };
  await page.route('**/api/v1/netbox/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/sites')) return route.fulfill({ json: { items: [{
      id: 1, name: row.title, slug: 'pop-teste', devices: 2, racks: 1, prefixes: 0, vlans: 0, has_valid_location: false,
    }] } });
    if (url.pathname.endsWith('/status')) return route.fulfill({ json: { configured: true, reachable: true, read_only: true, tls_verified: true } });
    if (url.pathname.endsWith('/preview')) return route.fulfill({ json: { preview_id: 1, token: 'synthetic-token', parameters, counts: blockedCounts, review, total: 1 } });
    if (url.pathname.endsWith('/apply')) applies++;
    return route.fulfill({ json: { id: 1, token: 'synthetic-token', parameters, counts: blockedCounts, review, total: 1, items: [row] } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'NetBox', exact: true }).click();
  await expect(page.getByText('Sem localização no NetBox')).toBeVisible();
  await page.getByRole('button', { name: 'Analisar e criar prévia' }).click();
  await expect(page.getByText('Lote bloqueado: informe latitude e longitude dos POPs no NetBox', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aplicar importação' })).toBeDisabled();
  expect(applies).toBe(0);
  await page.screenshot({path: testInfo.outputPath('localizacao-obrigatoria.png')});
});
