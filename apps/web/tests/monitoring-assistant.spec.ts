import { expect, test } from '@playwright/test';

const sync = { mode: 'live', last_success: 1760000000, failure: null };
const scope = { site_id: 1, q: '', limit: 5, after: 0 };
const selection = {
  mode: 'live', stamp: 'a'.repeat(64), too_many: false, next: null, rules_valid: true,
  radius: { state: 'ok', queried: 3, truncated: false },
  optical_draft: { optical: [{ onu: 'ONT-SIM', minimum_dbm: -24, via_olt: true, key: 'onu.rx[{pon},{onu_id}]' }] },
  rows: [{ asset_id: 7, code: 'SW-SIM', name: 'Switch laboratório', vendor: 'Huawei', model: 'S6730', kind: 'switch',
    status: 'sugerido', netbox: 'vinculado', host: {id: '42', name: 'SW-SIM', templates: ['Huawei S6730']},
    ports: [{ id: 9, label: 'GE 0/1', status: 'sugerido', kind: 'ethernet', key: 'net.if.status[ifOperStatus.1]', unit: '' }],
    correlation: { rows: 3, host_disagreements: 0, queried: 3, observed: 2 } }],
  actions: [
    { id: 'host:7', kind: 'host', asset_id: 7, name: 'Vincular host a SW-SIM' },
    { id: 'port:9', kind: 'port', asset_id: 7, name: 'Mapear GE 0/1 de SW-SIM', requires: 'host:7' },
  ],
};

test('revisa fontes e aplica somente após confirmar as sugestões selecionadas', async ({ page }) => {
  await page.setViewportSize({width: 390, height: 844});
  let applies = 0;
  const inventory = {
    sites: [{ id: 1, code: 'POP-SIM', name: 'POP fictício', geometry: { type: 'Point', coordinates: [-38,-3] } }],
    assets: [], ports: [], cables: [], fibers: [], customers: [], services: [], ctos: [], backbone: [], links: [],
    equipment_templates: [], cable_templates: [], rack_layouts: [], rack_placements: [], backbone_ports: [],
  };
  await page.route('**/api/v1/inventory', route => route.fulfill({json: inventory}));
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({json: {sync, assets: []}}));
  await page.route('**/api/v1/monitoring/hosts?*', route => route.fulfill({json: []}));
  await page.route('**/api/v1/monitoring/config', route => route.fulfill({json: {groups: [], mappings: [], templates: []}}));
  await page.route('**/api/v1/monitoring/assistant/preview', async route => {
    expect(route.request().postDataJSON()).toEqual({ scope, check_radius: true });
    await route.fulfill({json: selection});
  });
  await page.route('**/api/v1/monitoring/assistant/apply', async route => {
    expect(route.request().postDataJSON()).toEqual({ scope, stamp: selection.stamp, selected: ['port:9','host:7'], confirmed: true });
    applies++;
    await route.fulfill({json: { hosts: 1, ports: 1 }});
  });
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button', { name: 'Mostrar menu principal', exact: true }).click();
  await page.getByRole('button', { name: 'Zabbix', exact: true }).click();
  await page.getByRole('button', { name: 'Assistente', exact: true }).click();
  const assistant = page.getByRole('region', { name: 'Configuração assistida do monitoramento' });
  await assistant.getByLabel('POP piloto').selectOption('1');
  await assistant.getByRole('checkbox', { name: /Conferir uma amostra/ }).check();
  await assistant.getByRole('button', { name: 'Gerar prévia de vínculos' }).click();
  await expect(assistant.getByText('NetBox · vínculo local único')).toBeVisible();
  await expect(assistant.getByText(/Accounting observado: 2\/3/)).toBeVisible();
  await expect(assistant.getByRole('button', { name: 'Baixar proposta óptica (JSON)' })).toBeVisible();
  await assistant.getByText('1 portas analisadas').click();
  await expect(assistant.locator('code')).toHaveText('net.if.status[ifOperStatus.1]');
  const apply = assistant.getByRole('button', { name: 'Aplicar vínculos selecionados' });
  await expect(apply).toBeDisabled();
  await assistant.getByRole('checkbox', { name: 'Mapear GE 0/1 de SW-SIM' }).check();
  await expect(assistant.getByRole('checkbox', { name: 'Vincular host a SW-SIM' })).toBeChecked();
  await expect(apply).toBeDisabled();
  expect(applies).toBe(0);
  await assistant.getByRole('checkbox', { name: /Revisei as identidades/ }).check();
  await apply.click();
  await expect(assistant.getByText(/Vínculos locais salvos: 1 hosts e 1 portas/)).toBeVisible();
  expect(applies).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
