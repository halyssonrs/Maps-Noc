import { expect, test } from '@playwright/test';

const a = { port_id: 11, port_label: '100G-1', site_code: 'POP-FICTÍCIO', site_id: 1, asset_id: 1, asset_code: 'CORE-A' };
const z = { ...a, port_id: 12, asset_id: 2, asset_code: 'CORE-Z' };
const link = { id: 1, code: 'BB-FICTÍCIO', capacity_bps: 100e9, a, z };
const date = Math.floor(Date.now() / 1000);
const measure = { status: 'fresh', sample_at: date - 5, expires_at: date + 90, minimum: null, maximum: null, comparison: null };
const data = {
  link, mode: 'demo', config_status: 'configured', config_mode: 'demo', cache_status: 'fresh', generated_at: date,
  endpoints: {
    a: { ...a, host_id: 'demo:50', status: 'mapped', module_profile_code: 'QSFP28-ZR4', readings: [
      { ...measure, metric: 'tx_power', lane: 1, value: -1.32, unit: 'dBm', item_key: 'dom.tx[1]' },
      { ...measure, metric: 'rx_power', lane: 2, value: -19.2, unit: 'dBm', item_key: 'dom.rx[2]', comparison: 'below_minimum',
        minimum: { ...measure, status: 'configured', value: -18, source: 'configured' },
        maximum: { ...measure, value: -5, source: 'zabbix', item_key: 'dom.rx.max[2]' } },
      { ...measure, metric: 'temperature', lane: null, value: null, status: 'stale', unit: '°C', item_key: 'dom.temp' },
      { ...measure, metric: 'fec_corrected_total', lane: null, value: '18446744073709551615',
        unit: 'codewords', item_key: 'fec.counter' },
      { ...measure, metric: 'fec_uncorrectable_rate', lane: null, value: 1.5,
        unit: 'codewords/s', item_key: 'fec.rate' },
    ] },
    z: { ...z, host_id: null, status: 'not_configured', module_profile_code: null, readings: [] },
  },
};

test('mostra pontas, canais, fontes dos limites e semântica FEC no painel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await page.route('**/api/v1/inventory/backbone-topology', route => route.fulfill({ json: { links: [link] } }));
  let fail = false;
  await page.route('**/api/v1/monitoring/backbone-optics/1', route => {
    expect(route.request().method()).toBe('GET');
    return fail ? route.fulfill({ status: 503 }) : route.fulfill({ json: data });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Engenharia', exact: true }).click();
  await page.getByRole('button', { name: 'Óptica do backbone' }).click();
  await page.getByLabel('Enlace óptico cadastrado').selectOption('1');
  await expect(page.getByText('Demonstração · Dados fictícios')).toBeVisible();
  const first = page.getByRole('article', { name: 'Ponta A' });
  await expect(first.getByRole('region', { name: 'Canal 1' })).toContainText('-1,32 dBm');
  const lane = first.getByRole('region', { name: 'Canal 2' });
  await expect(lane).toContainText('-19,2 dBm');
  await expect(lane).toContainText('Mínimo: -18 dBm (configurado)');
  await expect(lane).toContainText('Máximo: -5 dBm (item Zabbix)');
  await expect(lane).toContainText('Abaixo do mínimo');
  await expect(first).toContainText('Desatualizado');
  await expect(first).toContainText('18.446.744.073.709.551.615 palavras-código');
  await expect(first).toContainText('1,5 palavras-código/s');
  await expect(page.getByRole('article', { name: 'Ponta Z' })).toContainText('Sem mapeamento');
  await expect(page.getByLabel('Enlace óptico cadastrado')).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
  if (process.env.SOUL_BACKBONE_OPTICS_SCREENSHOT) {
    await lane.scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.SOUL_BACKBONE_OPTICS_SCREENSHOT });
  }
  fail = true;
  await page.getByRole('button', { name: 'Atualizar leituras do cache' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Nenhuma leitura anterior é exibida' })).toBeVisible();
  await expect(first).toHaveCount(0);
});

test('expira uma amostra no painel sem interpretar o enlace como offline', async ({ page }) => {
  await page.route('**/api/v1/inventory/backbone-topology', route => route.fulfill({ json: { links: [link] } }));
  const row = { ...data.endpoints.a.readings[0], expires_at: date + 4 };
  await page.route('**/api/v1/monitoring/backbone-optics/1', route => route.fulfill({ json: {
    ...data, endpoints: { ...data.endpoints, a: { ...data.endpoints.a, readings: [row] } },
  } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Engenharia', exact: true }).click();
  await page.getByRole('button', { name: 'Óptica do backbone' }).click();
  await page.getByLabel('Enlace óptico cadastrado').selectOption('1');
  await expect(page.getByText('-1,32 dBm')).toBeVisible();
  await expect(page.getByText('Desconhecido', { exact: true })).toBeVisible({ timeout: 6_000 });
  await expect(page.getByText('-1,32 dBm')).toHaveCount(0);
});
