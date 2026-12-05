import { expect, test } from '@playwright/test';

test.skip(!process.env.SOUL_TEST_INVENTORY, 'Requer a API e a coleta simulada do Zabbix.');

test('exibe disponibilidade no mapa, consulta itens e configura mapeamentos por fabricante', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Estados do monitoramento' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Buscar endereço ou ativo' }).fill('OLT-HW-01');
  await page.getByRole('button', { name: /^OLT-HW-01/ }).click();
  const selection = page.getByRole('region', { name: 'Detalhes do elemento' });
  await expect(selection.getByText('Online', { exact: true })).toBeVisible();
  await selection.getByRole('button', { name: 'Ver telemetria' }).click();
  const panel = page.getByRole('complementary', { name: 'Monitoramento Zabbix' });
  const host = panel.getByRole('combobox', { name: 'Host do Zabbix' });
  await expect(panel.getByRole('region', { name: 'Métricas operacionais' })).toContainText('1,85 Gb/s');
  await expect(panel.getByRole('region', { name: 'Métricas operacionais' })).toContainText('ONUs offline');
  await panel.getByRole('combobox', { name: 'Grupo' }).selectOption('demo:g1');
  await host.selectOption('demo:2');
  await expect(panel.getByRole('region', { name: 'Disponibilidade do host' })).toContainText('Offline');
  await expect(panel.getByRole('region', { name: 'Problemas ativos' })).toContainText('OLT Parks sem resposta SNMP');
  await host.selectOption('demo:3');
  await expect(panel.getByRole('region', { name: 'Disponibilidade do host' })).toContainText('Desatualizado');
  await host.selectOption('demo:4');
  await expect(panel.getByRole('region', { name: 'Disponibilidade do host' })).toContainText('Indisponível');
  await expect(panel.getByRole('region', { name: 'Itens monitorados' })).toContainText('pon.state[1]');

  await panel.getByRole('button', { name: 'Mapeamentos' }).click();
  await panel.getByRole('combobox', { name: 'Fabricante da OLT' }).selectOption('Intelbras');
  await panel.getByRole('button', { name: 'Novo mapeamento' }).click();
  await panel.getByRole('combobox', { name: 'Template do Zabbix' }).fill('SOUL Demo Intelbras');
  const key = `pon.ficticia${Date.now()}[{target}]`;
  await panel.getByRole('textbox', { name: 'Chave do item' }).fill(key);
  await panel.getByRole('button', { name: 'Salvar mapeamento' }).click();
  await expect(panel.getByText('Mapeamento salvo.')).toBeVisible();
  await expect(panel.getByText(key, { exact: true })).toBeVisible();
});
