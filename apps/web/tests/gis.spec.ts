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

test('filtra a rede pelo caminho da PON usando o inventário', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e inventário fictício.');
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  const filters = page.getByRole('region', { name: 'Filtros do mapa' });
  await filters.getByRole('combobox', { name: 'POP no mapa' }).selectOption({ label: 'POP-DEMO' });
  await filters.getByRole('combobox', { name: 'OLT no mapa' }).selectOption({ label: 'OLT-HW-01' });
  await filters.getByRole('combobox', { name: 'PON no mapa' }).selectOption({ label: 'OLT-HW-01 · 0/1/0' });
  const search = page.getByRole('textbox', { name: 'Buscar endereço ou ativo' });
  await search.fill('ONT-DEMO-01');
  await expect(page.getByRole('button', { name: /^ONT-DEMO-01/ })).toBeVisible();
  await search.fill('OLT-ZTE-01');
  await expect(page.getByRole('button', { name: /^OLT-ZTE-01/ })).toHaveCount(0);
});

test('abre o cadastro do elemento a partir do modo de edição do mapa', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e inventário fictício.');
  const point: [number, number] = [-46.614, -23.563];
  const code = `POSTE-MAPA-${Date.now()}`;
  const created = await page.request.post('/api/v1/inventory/assets', {
    data: { code, kind: 'pole', name: 'Poste fictício', point },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  await page.goto('/');
  const toolbar = page.getByRole('region', { name: 'Cadastro direto no mapa' });
  await toolbar.getByRole('button', { name: 'Editar localização' }).click();
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  const map = page.getByTestId('map-canvas');
  const position = await page.evaluate(point => {
    const map = (window as any).__soulMap;
    map.jumpTo({ center: point, zoom: 17 });
    const { x, y } = map.project(point);
    return { x, y };
  }, point);
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await map.locator('canvas').click({ position });
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await expect(panel.getByRole('heading', { name: 'Editar Poste' })).toBeVisible();
  await panel.getByLabel('Longitude').fill('-46.615');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect.poll(async () => {
    const response = await page.request.get('/api/v1/inventory');
    return (await response.json()).assets.find((asset: { id: number }) => asset.id === id)?.geometry.coordinates[0];
  }).toBe(-46.615);
});
