import { expect, test } from '@playwright/test';

test('calcula o cenário e recalcula após trocar a derivação', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API local.');
  await page.goto('/');
  await page.getByRole('button', { name: 'Sandbox óptico' }).click();
  const panel = page.getByRole('complementary', { name: 'Sandbox óptico' });
  await panel.getByRole('button', { name: 'Calcular orçamento' }).click();
  const result = panel.getByRole('region', { name: 'Resultado calculado' });
  await expect(result).toContainText('3,20 km');
  const previous = await result.innerText();
  await panel.getByLabel('Potência na saída usada (%)').fill('80');
  await panel.getByRole('button', { name: 'Calcular orçamento' }).click();
  await expect(result).not.toHaveText(previous);
  await expect(result).toContainText('Margem após reserva');
});
