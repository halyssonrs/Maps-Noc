import { expect, test } from '@playwright/test';

test.skip(!process.env.SOUL_TEST_INVENTORY, 'Requer API de inventário com banco descartável.');

test('salva um poste sem código digitado e exibe o identificador gerado', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await panel.getByLabel('Categoria').selectOption('pole');
  await panel.getByRole('button', { name: 'Novo cadastro' }).click();
  await expect(panel.getByLabel('Código', { exact: true })).toHaveValue('');
  const name = 'Poste automático ' + Date.now();
  await panel.getByLabel('Nome', { exact: true }).fill(name);
  await panel.getByLabel('Longitude').fill('-46.61');
  await panel.getByLabel('Latitude').fill('-23.55');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(panel.getByText(/Cadastro salvo\. Código do poste: POSTE-\d{6,}\./)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('poste-automatico.png') });
  await panel.getByLabel('Filtrar cadastros').fill(name);
  await expect(panel.getByRole('article').filter({ hasText: name }).getByText(/^POSTE-\d{6,}$/)).toBeVisible();
});
