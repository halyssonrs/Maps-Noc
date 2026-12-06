import { expect, test } from '@playwright/test';

test('seleciona um projeto e cadastra um poste pela barra do mapa', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e inventário fictício.');
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const inventory = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await inventory.getByRole('button', { name: 'Projetos' }).click();
  const project = inventory.getByRole('article').filter({ hasText: 'GIS-DEMO' });
  await project.getByRole('button', { name: 'Exibir no mapa' }).click();
  await inventory.getByRole('button', { name: 'Fechar inventário' }).click();
  const toolbar = page.getByRole('region', { name: 'Cadastro direto no mapa' });
  await expect(toolbar.getByText('GIS-DEMO')).toBeVisible();
  await toolbar.getByRole('button', { name: 'Poste', exact: true }).click();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await map.locator('canvas').click({ position: { x: 350, y: 300 } });
  await expect(inventory.getByRole('heading', { name: 'Cadastrar Poste' })).toBeVisible();
  await expect(inventory.getByLabel('Longitude')).not.toHaveValue('');
  const code = `GIS-POSTE-${Date.now()}`;
  await inventory.getByLabel('Código', { exact: true }).fill(code);
  await inventory.getByLabel('Nome', { exact: true }).fill('Poste fictício');
  await inventory.getByRole('button', { name: /salvar/i }).click();
  await expect(inventory.getByText(code)).toBeVisible();
  await inventory.getByRole('button', { name: 'Histórico' }).click();
  await expect(inventory.getByText(/Criação · Equipamento/).first()).toBeVisible();
});
