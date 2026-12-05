import { expect, test } from '@playwright/test';

test('protege a área da aplicação e exibe apenas resumo para consulta', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_AUTH !== 'true', 'Requer frontend com autenticação habilitada.');
  let authenticated = false;
  await page.route('**/api/v1/auth/*', async route => {
    const action = route.request().url().split('/').at(-1);
    if (action === 'login') authenticated = true;
    if (action === 'logout') {
      authenticated = false;
      return route.fulfill({ status: 204 });
    }
    if (!authenticated) return route.fulfill({ status: 401, json: {} });
    if (action === 'overview') return route.fulfill({ json: { states: { online: 2 }, last_success: null, collection_failed: false } });
    return route.fulfill({ json: { username: 'consulta-demo', role: 'viewer' } });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'SOUL Maps NOC' })).toBeVisible();
  await expect(page.getByTestId('map-canvas')).toHaveCount(0);
  await page.getByLabel('Usuário').fill('consulta-demo');
  await page.getByLabel('Senha').fill(crypto.randomUUID());
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Resumo do monitoramento' })).toBeVisible();
  await expect(page.getByText('Online', { exact: true })).toBeVisible();
  await expect(page.getByTestId('map-canvas')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Auditoria' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();
});
