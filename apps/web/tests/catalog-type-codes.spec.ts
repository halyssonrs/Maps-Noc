import { expect, test } from '@playwright/test';

test.skip(!process.env.SOUL_TEST_INVENTORY, 'Requer a API de inventário com banco descartável.');

test('define um código por tipo, aplica aos postes e mantém o identificador de cada unidade', async ({ page, request }, testInfo) => {
  const path = '/api/v1/inventory/catalog/type-codes/pole';
  const inventory = '/api/v1/inventory';
  const point = [-46.61, -23.55];
  const suffix = Date.now();
  const snapshotResponse = await request.get(inventory);
  expect(snapshotResponse.ok()).toBeTruthy();
  const snapshot = await snapshotResponse.json();
  const previous = snapshot.catalog_type_codes.find((row: { kind: string }) => row.kind === 'pole')?.code ?? null;
  const older = 'POSTE-CAT-A-' + suffix;
  const newer = 'POSTE-CAT-B-' + suffix;
  try {
    const asset = await request.post(inventory + '/assets', { data: { kind: 'pole', name: 'Poste A', code: older, point } });
    expect(asset.status()).toBe(201);
    await page.goto('/');
    await page.getByRole('button', { name: 'Inventário', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
    await panel.getByRole('button', { name: 'Catálogo', exact: true }).click();
    await panel.getByLabel('Tipo de catálogo').selectOption('type');
    await panel.getByLabel('Tipo de item').selectOption('pole');
    await panel.getByRole('textbox', { name: /^Código padrão/ }).fill('01');
    await panel.getByRole('button', { name: 'Salvar código padrão' }).click();
    await expect(panel.getByText('Código padrão salvo.')).toBeVisible();
    await expect(panel.getByRole('list', { name: 'Códigos configurados' }).getByText('01', { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('catalogo-por-tipo.png') });

    await panel.getByRole('button', { name: 'Cadastro', exact: true }).click();
    await panel.getByLabel('Categoria').selectOption('pole');
    await panel.getByRole('button', { name: 'Novo cadastro' }).click();
    await expect(panel.getByLabel(/^Código de catálogo/)).toHaveValue('01');
    await expect(panel.getByLabel('Código', { exact: true })).toHaveValue('');
    await panel.getByLabel('Código', { exact: true }).fill(newer);
    await panel.getByLabel('Nome').fill('Poste B');
    await panel.getByLabel('Longitude').fill(String(point[0]));
    await panel.getByLabel('Latitude').fill(String(point[1]));
    await panel.getByRole('button', { name: 'Salvar cadastro' }).click();

    await panel.getByLabel('Filtrar cadastros').fill('01');
    for (const code of [older, newer]) {
      await expect(panel.getByRole('article').filter({ hasText: code }).getByText('Código de catálogo: 01')).toBeVisible();
    }
  } finally {
    const restore = await request.put(path, { data: { code: previous } });
    expect(restore.ok()).toBeTruthy();
  }
});
