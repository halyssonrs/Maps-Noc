import { expect, test } from '@playwright/test';

test('recebe indicadores pelo WebSocket e filtra por cidade, POP, OLT e PON', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e inventário fictício.');
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC' }).click();
  const panel = page.getByRole('complementary', { name: 'Painel NOC' });
  await expect(panel.getByText('Ao vivo', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByText('Clientes online').locator('..')).toContainText('1');
  await expect(panel.getByText('Clientes offline').locator('..')).toContainText('1');
  await expect(panel.getByText('OLT Parks sem resposta SNMP')).toBeVisible();
  await expect(panel.getByText('BB-DEMO-100G')).toBeVisible();
  const diagnoses = panel.getByRole('region', { name: 'Hipóteses de diagnóstico' });
  const oltHypothesis = diagnoses.getByRole('article').filter({ hasText: 'Indisponibilidade de OLT · OLT-PKS-01' });
  await expect(oltHypothesis).toContainText('Confiança Alta');
  await oltHypothesis.getByText('Ver evidências').click();
  await expect(oltHypothesis.getByText(/Zabbix ·/)).toBeVisible();
  await panel.getByRole('combobox', { name: 'Cidade', exact: true }).selectOption({ label: 'São Paulo' });
  await panel.getByRole('combobox', { name: 'POP', exact: true }).selectOption({ label: 'POP-DEMO' });
  await panel.getByRole('combobox', { name: 'OLT', exact: true }).selectOption({ label: 'OLT-PKS-01' });
  await panel.getByRole('combobox', { name: 'Porta PON', exact: true }).selectOption({ label: 'OLT-PKS-01 · 1' });
  await expect(panel.getByText('Clientes online').locator('..')).toContainText('0');
  await expect(panel.getByText('PONs com problemas').locator('..')).toContainText('1');
  await expect(panel.getByText('OLT-HW-01 · PON')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(panel.getByText('Clientes online').locator('..')).toContainText('1');
});


test('reconecta e troca o último retrato sem recarregar a página', async ({ page }) => {
  let connections = 0;
  await page.routeWebSocket('**/api/v1/noc/stream', socket => {
    connections++;
    socket.send(JSON.stringify({
      type: 'snapshot', generated_at: 1767268800,
      sites: [], olts: [], ports: [], onus: [], ctos: [], alarms: [], backbone: [],
      asset_states: {}, asset_sites: {}, scope_assets: {}, scope_cables: {},
      radius: 'ok', zabbix: { last_success: null, state: 'unavailable' },
      sessions: [{ customer_id: 1, pon_id: null, state: connections === 1 ? 'online' : 'offline' }],
    }));
    if (connections === 1) setTimeout(() => { void socket.close(); }, 700);
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC' }).click();
  const panel = page.getByRole('complementary', { name: 'Painel NOC' });
  await expect(panel.getByText('Clientes online').locator('..')).toContainText('1');
  await expect(panel.getByText('Reconectando…', { exact: true })).toBeVisible();
  await expect(panel.getByText('Clientes offline').locator('..')).toContainText('1');
  await expect(panel.getByText('Ao vivo', { exact: true })).toBeVisible();
});
