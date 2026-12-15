import { expect, test } from '@playwright/test';

test.skip(process.env.SOUL_TEST_AUTH !== 'true', 'Requer frontend com autenticação habilitada.');

test('não abre a aplicação até confirmar o segundo fator ou recuperação', async ({ page }) => {
  let authenticated = false;
  const calls: { username: string; password: string; otp?: string }[] = [];
  const account = { username: 'admin-teste', role: 'admin' };
  await page.route('**/api/v1/auth/session', route => route.fulfill(authenticated
    ? { json: account } : { status: 401, json: {} }));
  await page.route('**/api/v1/auth/login', route => {
    const data = route.request().postDataJSON();
    calls.push(data);
    if (data.otp !== 'codigo-recuperacao-ficticio') {
      return route.fulfill({ status: 401, json: { detail: { code: 'mfa_required' } } });
    }
    authenticated = true;
    return route.fulfill({ json: account });
  });
  await page.goto('/');
  await page.getByLabel('Usuário', { exact: true }).fill(account.username);
  await page.getByLabel('Senha', { exact: true }).fill('senha-longa-ficticia');
  await page.getByRole('button', { name: 'Entrar' }).click();
  const factor = page.getByLabel('Código de autenticação');
  await expect(factor).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sair' })).toHaveCount(0);
  await factor.fill('123456');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert')).toHaveText(/Código inválido/);
  await expect(factor).toHaveValue('');
  await factor.fill('codigo-recuperacao-ficticio');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('button', { name: 'Sair' })).toBeVisible();
  expect(calls).toEqual([
    { username: account.username, password: 'senha-longa-ficticia' },
    { username: account.username, password: 'senha-longa-ficticia', otp: '123456' },
    { username: account.username, password: 'senha-longa-ficticia', otp: 'codigo-recuperacao-ficticio' },
  ]);
});

test('orienta administrador sem cadastro quando o segundo fator é obrigatório', async ({ page }) => {
  await page.route('**/api/v1/auth/session', route => route.fulfill({ status: 401, json: {} }));
  await page.route('**/api/v1/auth/login', route => route.fulfill({
    status: 403, json: { detail: { code: 'mfa_enrollment_required' } },
  }));
  await page.goto('/');
  await page.getByLabel('Usuário', { exact: true }).fill('admin-teste');
  await page.getByLabel('Senha', { exact: true }).fill('senha-longa-ficticia');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert')).toHaveText(/ainda não foi configurada/);
  await expect(page.getByLabel('Código de autenticação')).toHaveCount(0);
  await expect(page.getByLabel('Senha', { exact: true })).toHaveValue('');
});

test('cadastra autenticador e mostra códigos de uso único sem persistir', async ({ page }) => {
  const account = { username: 'admin-teste', role: 'admin' };
  const syntheticCode = 'codigo-ficticio-uso-unico';
  const manualSeed = 'JBSWY3DPEHPK3PXP';
  const state = { available: true, enrolled: false, required: false };
  await page.route('**/api/v1/auth/session', route => route.fulfill({ json: account }));
  await page.route('**/api/v1/auth/security/**', route => route.fulfill({ json: { sessions: [], events: [] } }));
  await page.route('**/api/v1/auth/audit', route => route.fulfill({ json: { events: [], next: null } }));
  await page.route('**/api/v1/auth/mfa/status', route => route.fulfill({ json: state }));
  await page.route('**/api/v1/auth/mfa/setup', async route => {
    expect(route.request().postDataJSON()).toEqual({ password: 'senha-longa-ficticia' });
    await route.fulfill({ json: {
      secret: manualSeed, setup_token: 'setup-teste', otpauth_uri: 'otpauth://totp/MapsNOC:teste?secret=' + manualSeed,
    } });
  });
  await page.route('**/api/v1/auth/mfa/confirm', async route => {
    expect(route.request().postDataJSON()).toEqual({ password: 'senha-longa-ficticia', otp: '123456', setup_token: 'setup-teste' });
    state.enrolled = true;
    await route.fulfill({ json: { recovery_codes: [syntheticCode] } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Segurança', exact: true }).click();
  await page.getByLabel('Senha atual').fill('senha-longa-ficticia');
  await page.getByRole('button', { name: 'Configurar autenticador' }).click();
  await expect(page.getByLabel('Chave do autenticador')).toHaveValue(manualSeed);
  await expect(page.getByLabel('Senha atual')).toHaveValue('');
  await page.getByLabel('Senha atual').fill('senha-longa-ficticia');
  await page.getByLabel('Código de seis dígitos').fill('123456');
  await page.getByRole('button', { name: 'Ativar dois fatores' }).click();
  await expect(page.getByText(syntheticCode, { exact: true })).toBeVisible();
  await expect(page.getByLabel('Chave do autenticador')).toHaveCount(0);
  await page.getByRole('button', { name: 'Já guardei os códigos' }).click();
  await expect(page.getByText(syntheticCode, { exact: true })).toHaveCount(0);
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  expect(storage).not.toContain(syntheticCode);
  expect(storage).not.toContain(manualSeed);
});
