import { expect, test } from '@playwright/test';

test('executes read-only probes on explicit action and paginates mappings', async ({page}) => {
  let probes = 0;
  await page.route('**/api/v1/integrations/netbox/test', async route => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postData()).toBeNull();
    probes++;
    await route.fulfill({json: { source: 'netbox', result: 'tls',
      message: 'Confira o certificado da fonte.', checked_at: '2026-12-14T08:00:00Z' }});
  });
  await page.route('**/api/v1/integrations/unconfirmed-equipment?*', route => {
    const previous = new URL(route.request().url()).searchParams.get('after');
    return route.fulfill({json: { items: [{ id: previous === '0' ? 51 : 52,
      code: previous === '0' ? 'OLT-TESTE' : 'SW-TESTE', name: 'Simulado', kind: 'olt',
      site_code: 'POP-TESTE', zabbix_links: 0, netbox_links: 1, zabbix_visible: false }],
      zabbix: {mode: 'demo', last_success: null}, next: previous === '0' ? 51 : null }});
  });
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button', {name: 'Integrações', exact: true}).click();
  const center = page.getByRole('complementary', {name: 'Central de integrações'});
  await expect(center).toBeVisible();
  expect(probes).toBe(0);
  await center.getByRole('button', {name: 'Testar NetBox'}).click();
  await expect(center.getByText('Certificado / TLS')).toBeVisible();
  expect(probes).toBe(1);
  await center.getByRole('button', {name: 'Vínculos pendentes'}).click();
  await expect(center.getByText('OLT-TESTE · Simulado')).toBeVisible();
  await expect(center.getByText(/Cache Zabbix: demonstração/)).toBeVisible();
  await center.getByRole('button', {name: 'Próxima'}).click();
  await expect(center.getByText('SW-TESTE · Simulado')).toBeVisible();
  await center.getByRole('button', {name: 'Anterior'}).click();
  await expect(center.getByText('OLT-TESTE · Simulado')).toBeVisible();
  await center.getByRole('button', {name: 'Testar fontes'}).click();
  await center.getByRole('button', {name: 'Abrir prévia e importação NetBox'}).click();
  await expect(center).toBeHidden();
  await expect(page.getByRole('complementary', {name: 'Integração NetBox'})).toBeVisible();
});

test('reaches the center on a phone without horizontal page overflow', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/');
  const toggle = page.getByRole('button', {name: 'Integrações', exact: true});
  await expect(toggle).toBeInViewport({ratio: 1});
  await toggle.click();
  await expect(page.getByRole('complementary', {name: 'Central de integrações'})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('confirmed import can link existing NetBox records without creating or editing equipment', async ({page}) => {
  const counts = {create: 0, update: 0, conflict: 0, skip: 1};
  const token = 'ficticio-para-confirmacao';
  const parameters = {site_ids: null, include_racks: true, include_device_types: true, include_ips: true,
    include_prefixes: true, include_vlans: true, include_connections: true};
  const review = {counts: {new: 1}, blocked: false, pending: 0};
  let applies = 0;
  await page.route('**/api/v1/netbox/status', route => route.fulfill({json: {configured: true, reachable: true, read_only: true, tls_verified: true}}));
  await page.route('**/api/v1/netbox/sites', route => route.fulfill({json: {items: []}}));
  await page.route('**/api/v1/netbox/preview', route => route.fulfill({json: {preview_id: 99, token, counts, link_count: 1, parameters, review, total: 1}}));
  await page.route('**/api/v1/netbox/previews/99?*', route => route.fulfill({json: {
    id: 99, token, counts, link_count: 1, parameters, review, total: 1, items: [{
      object_type: 'device', netbox_id: 2, local_id: 100, action: 'skip', title: 'OLT EXISTENTE',
      adopt_link: true, detail: 'Vincular à OLT local.', payload: {}, fields: {}, conflicts: [],
    }],
  }}));
  await page.route('**/api/v1/netbox/previews/99/apply', async route => {
    expect(route.request().postDataJSON()).toEqual({token});
    applies++;
    await route.fulfill({json: {preview_id: 99, counts}});
  });
  await page.route('**/api/v1/netbox/objects?*', route => route.fulfill({json: {items: [], total: 0}}));
  await page.goto('/');
  await page.getByRole('button', {name: 'NetBox', exact: true}).click();
  const panel = page.getByRole('complementary', {name: 'Integração NetBox'});
  await panel.getByRole('button', {name: 'Analisar e criar prévia'}).click();
  await expect(panel.getByText('Vincular existente', {exact: true})).toBeVisible();
  const apply = panel.getByRole('button', {name: 'Aplicar importação'});
  await expect(apply).toBeDisabled();
  await panel.getByRole('checkbox', {name: /Li o resumo/}).check();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(panel.getByText(/Importação aplicada/)).toBeVisible();
  expect(applies).toBe(1);
});
