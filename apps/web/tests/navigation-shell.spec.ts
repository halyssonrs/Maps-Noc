import { expect, test } from '@playwright/test';

test('agrupa menus e salva atalhos favoritos sem consumir a área do mapa', async ({ page }) => {
  await page.goto('/');
  const navigation = page.getByRole('navigation', { name: 'Menu principal' });
  const canvas = page.getByTestId('map-canvas');
  const originalWidth = (await canvas.boundingBox())!.width;
  await expect(navigation.getByRole('region', { name: 'Integrações', exact: true })).toBeAttached();
  await navigation.getByRole('button', { name: 'Expandir menu lateral' }).click();
  await navigation.getByRole('button', { name: 'Favoritar: NetBox', exact: true }).click();
  await expect(navigation.getByRole('region', { name: 'Favoritos', exact: true })).toBeVisible();
  await page.reload();
  await expect(navigation.getByRole('button', { name: 'Favorito: NetBox', exact: true })).toBeVisible();
  await navigation.getByRole('button', { name: 'Remover dos favoritos: NetBox', exact: true }).click();
  await expect(navigation.getByRole('region', { name: 'Favoritos', exact: true })).toHaveCount(0);
  await navigation.getByRole('button', { name: 'Recolher menu lateral' }).click();
  await navigation.getByRole('button', { name: 'Camadas da rede', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Camadas e importação' })).not.toBeVisible();
  expect((await canvas.boundingBox())!.width).toBeGreaterThan(originalWidth + 150);
  await navigation.getByRole('button', { name: 'Camadas da rede', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Camadas e importação' })).toBeVisible();
});

test('atalhos abrem as áreas sem disparar na pesquisa', async ({ page }) => {
  await page.goto('/');
  const search = page.locator('.search input');
  await search.focus();
  await page.keyboard.press('Alt+Shift+3');
  const inventory = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await expect(inventory).toHaveCount(0);
  await search.blur();
  await page.keyboard.press('Alt+Shift+3');
  await expect(inventory).toBeVisible();
  await page.keyboard.press('Alt+Shift+1');
  await expect(inventory).toHaveCount(0);
});

test('atalhos principais e menu completo funcionam em tela estreita', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Menu principal' });
  const trigger = page.getByRole('button', { name: 'Mostrar menu principal', exact: true });
  const hidden = nav.getByRole('button', { name: 'NetBox', exact: true });
  await expect(nav.getByRole('button', { name: 'Engenharia', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(hidden).not.toBeVisible();
  await trigger.click();
  await expect(hidden).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('navegacao-mobile.png') });
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.click();
  await hidden.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('button', { name: 'NetBox', exact: true, includeHidden: true })).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('permite retrair camadas em tablet e alternar painéis sem perder camadas do mapa', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Menu principal' });
  const toggler = nav.getByRole('button', { name: 'Camadas da rede', exact: true });
  const layer = page.getByRole('switch', { name: 'Cabos ópticos' });
  await expect(layer).toBeVisible();
  await layer.uncheck();
  await toggler.click();
  await expect(layer).not.toBeVisible();
  await nav.getByRole('button', { name: 'Inventário', exact: true }).click();
  const inventory = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await expect(inventory).toBeVisible();
  await nav.getByRole('button', { name: 'NetBox', exact: true }).click();
  await expect(inventory).toHaveCount(0);
  await nav.getByRole('button', { name: 'Mapa', exact: true }).click();
  await toggler.click();
  await expect(layer).toBeVisible();
  await expect(layer).not.toBeChecked();
});
