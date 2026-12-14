import { expect, test } from '@playwright/test';

test('consulta a saúde só sob comando e nunca mantém resultado antigo após falha', async ({ page }) => {
  let calls = 0;
  await page.clock.install();
  await page.route('**/api/v1/noc/service-health', async route => {
    calls++;
    if (calls === 1) return route.fulfill({ status: 503, json: {
      status: 'unavailable', api: 'running', uptime_seconds: 1,
      database: { status: 'migration_required', schema_version: 40, required_version: 41 },
      zabbix_cache: { status: 'unavailable', last_success: null },
    } });
    if (calls === 2) return route.fulfill({ status: 200, json: {
      status: 'ready', api: 'running', uptime_seconds: 2,
      database: { status: 'ready', schema_version: 41, required_version: 41 },
      zabbix_cache: { status: 'fresh', last_success: 1787268790, mode: 'demo' },
    } });
    return route.abort();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC' }).click();
  await page.getByRole('button', { name: 'Saúde do sistema' }).click();
  const card = page.getByRole('region', { name: 'Saúde do Maps NOC' });
  await expect(card).toBeVisible();
  expect(calls).toBe(0);
  await card.getByRole('button', { name: 'Verificar saúde' }).click();
  await expect(card).toContainText('Banco: migração pendente');
  await expect(card).toContainText('Esquema: 40 · exigido 41');
  await card.getByRole('button', { name: 'Verificar novamente' }).click();
  await expect(card).toContainText('Banco: disponível');
  await expect(card).toContainText('Cache Zabbix: recente (demonstração)');
  await page.clock.fastForward(60_001);
  await expect(card).toContainText('Verificação vencida.');
  await expect(card).not.toContainText('Banco: disponível');
  expect(calls).toBe(2);
  await card.getByRole('button', { name: 'Verificar novamente' }).click();
  await expect(card).toContainText('Não foi possível consultar a saúde.');
  await expect(card).not.toContainText('Banco: disponível');
});
