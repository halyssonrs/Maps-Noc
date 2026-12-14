import { expect, test } from '@playwright/test';
import { inMaintenance } from '../src/maintenanceLayer';

test.use({ timezoneId: 'America/Fortaleza' });

test('associação da janela distingue POP, OLT, PON e backbone por tipo e ID', () => {
  const common = { id: 1, target_id: 10, target_label: 'Fictício', starts_at: 10, ends_at: 20, created_at: 0,
    reason: 'Teste fictício', cancelled_at: null, suppress_telegram: false };
  expect(inMaintenance([{ ...common, scope: 'pon' }], { olt: 10, pon: 11 })).toBe(false);
  expect(inMaintenance([{ ...common, scope: 'pon' }], { olt: 1, pon: 10 })).toBe(true);
  expect(inMaintenance([{ ...common, scope: 'pop' }], { site: 10, olt: 1, pon: 5 })).toBe(true);
  expect(inMaintenance([{ ...common, scope: 'backbone' }], { site: 10, olt: 10, pon: 10 })).toBe(false);
});

test('programa e cancela uma janela local no Painel NOC sem opção de suprimir Telegram', async ({ page }, info) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API local e banco descartável com migração 045.');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC', exact: true }).click();
  await page.getByRole('button', { name: 'Manutenção programada' }).click();
  const panel = page.getByRole('region', { name: 'Manutenção programada' });
  await expect(panel).toContainText('Suprimir avisos exige sessão administrativa autenticada.');
  await expect(panel.getByRole('checkbox', { name: /suprimir/i })).toHaveCount(0);
  await panel.getByLabel('Escopo').selectOption('pop');
  const firstTarget = panel.getByRole('combobox', { name: 'Alvo', exact: true }).locator('option').nth(1);
  await expect(firstTarget).toHaveCount(1);
  await panel.getByRole('combobox', { name: 'Alvo', exact: true }).selectOption((await firstTarget.getAttribute('value'))!);
  const now = Date.now();
  const dateAt = (offset: number) => new Date(now - 3*3_600_000 + offset).toISOString().slice(0, 16);
  await expect(panel).toContainText('America/Fortaleza');
  await panel.getByLabel('Início (horário local)').fill(dateAt(600_000));
  await panel.getByLabel('Fim (horário local)').fill(dateAt(3_600_000));
  await panel.getByLabel('Motivo', { exact: true }).fill('Janela sintética testada pelo NOC');
  await panel.getByRole('checkbox', { name: /confirmo o alvo/i }).check();
  const created = page.waitForResponse(r => r.url().endsWith('/api/v1/noc/maintenance') && r.request().method() === 'POST');
  await panel.getByRole('button', { name: 'Programar janela' }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  expect(Date.parse(response.request().postDataJSON().starts_at)).toBe(Math.floor((now + 600_000) / 60_000) * 60_000);
  await expect(panel).toContainText('Janela programada.');
  const row = panel.locator('article').filter({ hasText: 'Janela sintética testada' });
  await expect(row).toContainText('Programada');
  await expect(row).toContainText('Somente sinalização');
  await row.getByRole('button', { name: /cancelar janela/i }).click();
  await row.getByLabel('Motivo do cancelamento').fill('Encerramento do laboratório');
  await row.getByRole('checkbox', { name: /confirmo o cancelamento/i }).check();
  await row.getByRole('button', { name: 'Confirmar cancelamento' }).click();
  await expect(panel).toContainText('O registro foi preservado no histórico.');
  await panel.getByRole('button', { name: 'Histórico de janelas' }).click();
  await expect(row).toContainText('Cancelada');
  await expect(row).toContainText('Encerramento do laboratório');
  await page.screenshot({ path: info.outputPath('maintenance-mobile.png') });
});
