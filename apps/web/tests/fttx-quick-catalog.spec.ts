import { expect, test } from '@playwright/test';

test.skip(!process.env.SOUL_TEST_INVENTORY, 'Requer API de inventário com banco descartável.');

test('cria POP sem digitar código e encontra perfis de cabo no catálogo', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await panel.getByLabel('Categoria').selectOption('pop');
  await panel.getByRole('button', { name: 'Novo cadastro' }).click();
  await expect(panel.getByLabel('Código', { exact: true })).toHaveValue('');
  await expect(panel.getByLabel(/^Código de catálogo/)).toHaveValue('CAT-POP');
  await panel.getByLabel('Nome', { exact: true }).fill('POP de teste ' + Date.now());
  await panel.getByLabel('Longitude').fill('-46.61');
  await panel.getByLabel('Latitude').fill('-23.55');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(panel.getByText(/Cadastro salvo\. Código: POP-\d{6,}\./)).toBeVisible();
  await panel.getByRole('button', { name: 'Catálogo', exact: true }).click();
  await panel.getByLabel('Tipo de catálogo').selectOption('cable');
  const search = panel.getByLabel('Pesquisar código, fabricante ou modelo');
  await search.fill('FTTX-ASU-144');
  await expect(panel.getByRole('article').filter({ hasText: 'FTTX-ASU-144' })).toHaveCount(1);
  await expect(panel.getByRole('article').getByText('ASU · 144 FO')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('catalogo-fttx.png') });
});
