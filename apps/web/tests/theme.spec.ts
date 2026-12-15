import { expect, test, type Locator } from '@playwright/test';

async function contrast(locator: Locator) {
  return locator.evaluate(element => {
    const style = getComputedStyle(element);
    function brightness(value: string) {
      const rgb = value.match(/[\d.]+/g)?.slice(0, 3).map(Number);
      if (!rgb || rgb.length !== 3) throw new Error(`Cor RGB esperada: ${value}`);
      const linear = rgb.map(channel => {
        const val = channel / 255;
        return val <= 0.04045 ? val / 12.92 : ((val + 0.055) / 1.055) ** 2.4;
      });
      return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    }
    const fg = brightness(style.color);
    const bg = brightness(style.backgroundColor);
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  });
}

test('alternância real de tema preserva a base e o zoom do mapa e reaplica a preferência', async ({ page }, testInfo) => {
  test.skip(process.env.SOUL_TEST_AUTH === 'true', 'Fluxo do mapa no modo local.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const control = page.getByRole('button', { name: 'Tema claro', exact: true });
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await expect(control).toHaveAttribute('aria-pressed', 'false');
  const basemap = page.getByRole('button', { name: /^Base /  });
  const zoom = page.getByLabel('Nível de zoom');
  const beforeZoom = await zoom.textContent();
  const beforeBasemap = await basemap.textContent();
  await page.getByRole('button', { name: 'Aproximar', exact: true }).click();
  await expect(zoom).not.toHaveText(beforeZoom!);
  const currentZoom = await zoom.textContent();
  await expect.poll(() => page.evaluate(() => (window as any).__soulMap?.loaded() ?? false)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('mapa-escuro.png') });
  await control.focus();
  await control.press('Enter');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await expect(control).toHaveAttribute('aria-pressed', 'true');
  expect(await contrast(page.locator('html'))).toBeGreaterThan(4.5);
  expect(await contrast(control)).toBeGreaterThan(4.5);
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await expect(basemap).toHaveText(beforeBasemap!);
  await expect(zoom).toHaveText(currentZoom!);
  await page.screenshot({ path: testInfo.outputPath('mapa-claro.png') });
  await page.reload();
  await expect(control).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await control.click();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
});

test('tema claro restaurado no celular mantém o controle acessível sem rolagem lateral', async ({ page }, testInfo) => {
  test.skip(process.env.SOUL_TEST_AUTH === 'true', 'Fluxo móvel no modo local.');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => window.localStorage.setItem('soul-maps-ui-theme', 'light'));
  await page.goto('/');
  const control = page.getByRole('button', { name: 'Tema claro', exact: true });
  await expect(control).toBeVisible();
  await expect(control).toHaveCSS('height', '42px');
  const box = await control.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect.poll(() => page.evaluate(() => (window as any).__soulMap?.loaded() ?? false)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('mapa-claro-mobile.png') });
});

test('tema e legibilidade no formulário autenticado antes do login', async ({ page }, testInfo) => {
  test.skip(process.env.SOUL_TEST_AUTH !== 'true', 'Ativar SOUL_TEST_AUTH=true.');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/auth/session', route => route.fulfill({ status: 401, json: {} }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Tema claro', exact: true }).click();
  const input = page.getByLabel('Usuário', { exact: true });
  await expect(input).toHaveCSS('font-size', '16px');
  expect(await contrast(input)).toBeGreaterThan(4.5);
  expect(await contrast(page.getByRole('button', { name: 'Entrar', exact: true }))).toBeGreaterThan(4.5);
  await page.screenshot({ path: testInfo.outputPath('login-claro-mobile.png') });
  await page.reload();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
});
