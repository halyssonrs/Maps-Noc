import { expect, test } from '@playwright/test';

test('relatórios gerenciais distinguem ausência de leitura, disponibilizam filtros e exportações', async ({ page }) => {
  let requested = '';
  const site = { site_id: 121, site: 'POP-SINTÉTICO' };
  const pon = { ...site, pon_id: 123, olt: 'OLT-SINTÉTICA', pon: 'PON-1' };
  const metrics = { availability_percent: null, coverage_percent: 0, unknown_seconds: 604800, offline_seconds: 0,
    opened: 2, recovered: 1, unresolved: 1, planned_opened: 0, recurrences: 1, mttr_seconds: 1800, registered_onus: 32 };
  await page.route('**/api/v1/noc/reports/management?*', async route => {
    requested = new URL(route.request().url()).search;
    return route.fulfill({ json: { from: 1700000000, until: 1700604800,
      sites: [{ ...site, ...metrics, pons: 1, capacity: null }], pons: [{ ...pon, ...metrics }],
      options: { sites: [site], pons: [pon] } } });
  });
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC' }).click();
  await page.getByRole('button', { name: 'Relatórios gerenciais' }).click();
  const panel = page.getByRole('region', { name: 'Relatórios gerenciais' });
  await expect(panel.getByText('Sem evidência', { exact: true })).toBeVisible();
  await expect(panel.getByText('não representa SLA contratual', { exact: false })).toBeVisible();
  await panel.getByLabel('POP do relatório', { exact: true }).selectOption('121');
  await panel.getByLabel('PON do relatório', { exact: true }).selectOption('123');
  await panel.getByLabel('Período do relatório', { exact: true }).selectOption('7');
  await panel.getByRole('button', { name: 'Consultar relatório' }).click();
  await expect.poll(() => requested).toBe('?days=7&site_id=121&pon_id=123');
  await expect(panel.getByRole('heading', { name: 'POP-SINTÉTICO / OLT-SINTÉTICA / PON-1' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Exportar Excel' })).toHaveAttribute('href', /site_id=121&pon_id=123&format=xlsx/);
  await expect(panel.getByRole('link', { name: 'Exportar PDF' })).toHaveAttribute('href', /format=pdf/);
  if(process.env.SOUL_REPORT_SCREENSHOT) await page.screenshot({path:process.env.SOUL_REPORT_SCREENSHOT,fullPage:true});
});
