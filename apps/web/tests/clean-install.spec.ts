import { expect, test } from '@playwright/test';

test('a instalação sem demo não inventa inventário nem exemplos quando a API cai', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_CLEAN !== 'true', 'Requer o frontend sem demonstração.');
  await page.route('**/api/v1/**', route => route.fulfill({ status: 503, json: {} }));
  await page.goto('/');
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false');
  await expect(page.getByText('Dados fictícios', { exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => {
    const map = (window as any).__soulMap;
    const nodes = await map.getSource('noc-nodes').getData();
    const links = await map.getSource('noc-links').getData();
    return [nodes.features.length, links.features.length, Boolean(map.getSource('schematic-streets'))];
  })).toEqual([0, 0, false]);
  await page.getByRole('textbox', { name: 'Buscar endereço ou ativo' }).fill('POP-DEMO');
  await expect(page.getByText('Nenhum resultado encontrado.')).toBeVisible();
  await page.getByRole('button', { name: 'Sandbox óptico' }).click();
  await expect(page.getByLabel('Potência TX da OLT (dBm)')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Carregar exemplo fictício' })).toHaveCount(0);
});
