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
  await expect(page.getByRole('button', { name: 'Usuários' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();
});

test('administrador cadastra uma conta somente leitura no menu Usuários', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_AUTH !== 'true', 'Requer frontend com autenticação habilitada.');
  let adminCount = 2;
  const users: { id: number; username: string; role: string; active: boolean }[] = [];
  await page.route('**/api/v1/auth/session', route => route.fulfill({ json: { username: 'admin-teste', role: 'admin' } }));
  await page.route('**/api/v1/auth/users*', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { users, next: null, admin_count: adminCount, admin_limit: 3 } });
    const fields = route.request().postDataJSON();
    expect(fields).toEqual({ username: 'leitor-teste', role: 'viewer', password: 'senha-ficticia-longa' });
    const user = { id: 1, username: fields.username, role: fields.role, active: true };
    users.push(user);
    return route.fulfill({ status: 201, json: user });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Usuários' }).click();
  await expect(page.getByText('Administradores: 2/3')).toBeVisible();
  await page.getByLabel('Login', { exact: true }).fill('leitor-teste');
  await expect(page.getByLabel('Perfil')).toHaveValue('viewer');
  await page.getByLabel('Senha', { exact: true }).fill('senha-ficticia-longa');
  await page.getByLabel('Confirme a senha').fill('senha-incorreta-longa');
  await page.getByRole('button', { name: 'Cadastrar usuário' }).click();
  await expect(page.getByRole('alert')).toHaveText('As senhas não coincidem.');
  expect(users).toHaveLength(0);
  await page.getByLabel('Confirme a senha').fill('senha-ficticia-longa');
  await page.getByRole('button', { name: 'Cadastrar usuário' }).click();
  await expect(page.getByText('Usuário leitor-teste cadastrado.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Contas cadastradas' }).getByText('Somente leitura · Ativo')).toBeVisible();
  adminCount = 3;
  await page.getByRole('button', { name: 'Atualizar lista' }).click();
  await expect(page.getByText('Administradores: 3/3')).toBeVisible();
  await expect(page.getByLabel('Perfil').locator('option[value="admin"]')).toBeDisabled();
  await expect(page.getByLabel('Perfil').locator('option[value="viewer"]')).toBeEnabled();
});
