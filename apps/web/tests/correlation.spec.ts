import { expect, test } from '@playwright/test';

test('revisa um lote fictício e consulta o vínculo confirmado', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e inventário fictício.');
  await page.goto('/');
  await page.getByRole('button', { name: 'Correlação', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Correlação FTTH' });
  await panel.getByRole('button', { name: 'Importar', exact: true }).click();
  await panel.getByRole('button', { name: 'Carregar exemplo fictício' }).click();
  const content = panel.getByLabel('Conteúdo do lote');
  const rows = JSON.parse(await content.inputValue());
  await content.fill(JSON.stringify([...rows, ...rows]));
  await panel.getByRole('button', { name: 'Validar lote' }).click();
  await expect(panel.getByText(/Duplicado.*login/)).toHaveCount(2);
  await expect(panel.getByRole('button', { name: 'Confirmar e gravar' })).toBeDisabled();
  await content.fill(JSON.stringify(rows));
  await panel.getByRole('button', { name: 'Validar lote' }).click();
  await panel.getByRole('button', { name: 'Confirmar e gravar' }).click();
  await expect(panel.getByText('Vínculo gravado.')).toBeVisible();
  await panel.getByLabel('Cliente, login ou serial').fill('ONU-DEMO0001');
  await expect(panel.getByText(/Slot 1.*ONU ID 0/)).toBeVisible();
  await panel.getByRole('button', { name: 'Conferir RADIUS' }).click();
  await expect(panel.getByText(/Ativa.*NAS-DEMO-01/)).toBeVisible();
  await panel.getByRole('button', { name: 'Revisar', exact: true }).click();
  await expect(panel.getByLabel('Serial da ONU')).toHaveValue('ONU-DEMO0001');
  await panel.getByRole('button', { name: 'Validar associação' }).click();
  await expect(panel.getByRole('button', { name: 'Confirmar e gravar' })).toBeEnabled();
});
