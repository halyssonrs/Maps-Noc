import { test, expect } from '@playwright/test';

test('prévia das coordenadas bloqueia gravação até confirmação', async ({ page }) => {
  let applies = 0;
  await page.route('**/api/v1/inventory/customer-locations/preview', async route => {
    const req = route.request().postDataJSON();
    expect(req.source).toBe('radius');
    expect(req.format).toBe('csv');
    expect(req.content).toContain('ficticio@example.test');
    await route.fulfill({ json: { preview_token: 'a'.repeat(64), rows: [
      { row: 1, action: 'update', issues: [], customer_code: 'CLI-001', before: [-38.1, -4.5], after: [-38.2, -4.6] },
    ] } });
  });
  await page.route('**/api/v1/inventory/customer-locations/apply', async route => {
    applies++;
    expect(route.request().postDataJSON()).toMatchObject({ preview_token: 'a'.repeat(64), confirmed: true });
    await route.fulfill({ json: { updated: 1, unchanged: 0 } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Correlação', exact: true }).click();
  await page.getByRole('button', { name: 'Coordenadas', exact: true }).click();
  await page.getByLabel('Conteúdo das coordenadas').fill('username,longitude,latitude\nficticio@example.test,-38.2,-4.6');
  await page.getByRole('button', { name: 'Validar coordenadas' }).click();
  await expect(page.getByRole('region', { name: 'Prévia de coordenadas' })).toContainText('CLI-001');
  const apply = page.getByRole('button', { name: 'Aplicar coordenadas' });
  await expect(apply).toBeDisabled();
  await page.getByLabel(/Conferi a origem/).check();
  await apply.click();
  await expect(page.getByText('1 localização(ões) atualizada(s); 0 sem mudança.')).toBeVisible();
  expect(applies).toBe(1);
});

test('atualiza coordenadas pela interface e confirma no inventário real descartável', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');
  const tag = Date.now();
  const login = `browser-${tag}@example.test`;
  const add = async (path: string, data: object) => {
    const response = await page.request.post('/api/v1/inventory' + path, { data });
    expect(response.status()).toBe(201);
    return (await response.json()).id;
  };
  const onu = await add('/assets', { kind: 'ont', point: [-38.1,-4.5], code: `ONU-GEO-${tag}`, name: 'ONU fictícia' });
  const port = await add('/ports', { asset_id: onu, label: 'IN', kind: 'optical', direction: 'in' });
  const customer = await add('/customers', { code: `CLI-GEO-${tag}`, name: 'Cliente fictício',
    point: [-38.1,-4.5], service: { code: `S-GEO-${tag}`, pppoe_login: login, ont_port_id: port } });
  await page.goto('/');
  await page.getByRole('button', { name: 'Correlação', exact: true }).click();
  await page.getByRole('button', { name: 'Coordenadas', exact: true }).click();
  await page.getByLabel('Conteúdo das coordenadas').fill(`username;longitude;latitude\n${login};-38.11;-4.51`);
  await page.getByRole('button', { name: 'Validar coordenadas' }).click();
  await expect(page.getByRole('region', { name: 'Prévia de coordenadas' })).toContainText(`CLI-GEO-${tag}`);
  if (process.env.SOUL_GEO_IMPORT_SCREENSHOT) await page.screenshot({ path: process.env.SOUL_GEO_IMPORT_SCREENSHOT });
  await page.getByLabel(/Conferi a origem/).check();
  await page.getByRole('button', { name: 'Aplicar coordenadas' }).click();
  await expect(page.getByText('1 localização(ões) atualizada(s); 0 sem mudança.')).toBeVisible();
  const inv = await (await page.request.get('/api/v1/inventory')).json();
  expect(inv.customers.find((c: any) => c.id === customer).geometry.coordinates).toEqual([-38.11,-4.51]);
});
