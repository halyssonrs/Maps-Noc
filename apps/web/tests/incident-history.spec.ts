import { expect, test } from '@playwright/test';

test('consulta incidentes por CTO/cabo e situação sem misturar clientes', async ({ page }) => {
  await page.route('**/api/v1/noc/incidents/history?*', async route => {
    const params = new URL(route.request().url()).searchParams;
    const filtered = params.get('cto') === 'CTO-TESTE' && params.get('cable') === 'CABO-TESTE' && params.get('status') === 'open';
    const before = params.get('before');
    const row = { id: before ? 1 : 2, olt_id: 1, pon_id: 2, opened_at: 1767268800,
      resolved_at: null, mode: 'live', affected_onus: 2, olt: 'OLT-TESTE', pon: 'PON 1',
      ctos: ['CTO-TESTE'], confidence: 'medium', candidates: [{ cable_id: 20, code: 'CABO-TESTE', scope: 'cable', fiber_ids: [] }],
      telegram: { opening: null, recovery: null }, impact: { total: 12, online: 4, offline: 7, unknown: 1, radius_available: true, ctos: [] } };
    await route.fulfill({ json: { mode: 'live', incidents: filtered ? [row] : [], next_before: filtered && !before ? 2 : null } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC' }).click();
  await page.getByRole('button', { name: 'Central de incidentes', exact: true }).click();
  const history = page.getByRole('region', { name: 'Central de incidentes' });
  await history.getByLabel('Código da CTO').fill('CTO-TESTE');
  await history.getByLabel('Código do cabo').fill('CABO-TESTE');
  await history.getByLabel('Situação').selectOption('open');
  await history.getByRole('button', { name: 'Consultar histórico' }).click();
  await expect(history.getByText('7 de 12 clientes vinculados offline observados')).toBeVisible();
  await expect(history.getByText(/Trecho\(s\) candidato\(s\), não confirmado/)).toBeVisible();
  await history.getByRole('button', { name: 'Carregar mais incidentes' }).click();
  await expect(history.getByRole('article')).toHaveCount(2);
});
