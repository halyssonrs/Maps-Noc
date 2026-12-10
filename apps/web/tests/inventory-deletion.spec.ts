import { expect, test } from '@playwright/test';

test.skip(!process.env.SOUL_TEST_INVENTORY, 'Requer API com banco descartável.');

test('exclui POP pela lista, informa vínculos e usa confirmação na lixeira', async ({ page, request }, testInfo) => {
  const tag = Date.now();
  const code = `POP-LIXEIRA-${tag}`;
  const linkedCode = `SW-LIXEIRA-${tag}`;
  const point = [-46.6, -23.5];
  const base = '/api/v1/inventory';
  const created = await request.post(base + '/sites', { data: { code, name: code, point } });
  expect(created.status()).toBe(201);
  const pop = (await created.json()).id;
  const linked = await request.post(base + '/assets', { data: { code: linkedCode, name: linkedCode, point, kind: 'switch', site_id: pop } });
  expect(linked.status()).toBe(201);
  const device = (await linked.json()).id;

  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await panel.getByLabel('Filtrar cadastros').fill(code);
  await panel.getByRole('button', { name: `Excluir ${code}` }).click();
  const archive = page.getByRole('dialog', { name: `Arquivar POP ${code}` });
  await expect(archive.getByText('equipamento no POP')).toBeVisible();
  await expect(archive.getByText('Bloqueia arquivamento')).toBeVisible();
  await expect(archive.getByText(/escolha outro POP/)).toBeVisible();
  await expect(archive.getByRole('alert')).toContainText('Nenhum item foi alterado');
  await expect(archive.getByRole('button', { name: 'Arquivar na lixeira' })).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath('dependencias-pop.png') });
  await archive.getByRole('button', { name: 'Cancelar' }).click();

  expect((await request.delete(`${base}/assets/${device}`)).status()).toBe(204);
  await panel.getByRole('button', { name: `Excluir ${code}` }).click();
  await expect(archive.getByRole('button', { name: 'Arquivar na lixeira' })).toBeEnabled();
  await archive.getByRole('button', { name: 'Arquivar na lixeira' }).click();
  await expect(panel.getByText('Registro arquivado na lixeira.')).toBeVisible();

  expect((await request.delete(`${base}/assets/${device}/permanent?confirm=${linkedCode}`)).status()).toBe(204);
  await page.getByRole('button', { name: 'Lixeira do inventário', exact: true }).click();
  const trashRow = page.locator('.trash-item').filter({ hasText: code });
  await trashRow.getByRole('button', { name: 'Excluir definitivo' }).click();
  const purge = page.getByRole('dialog', { name: 'Excluir definitivamente POP' });
  await purge.getByRole('textbox').fill(code);
  await purge.getByRole('button', { name: 'Excluir definitivamente' }).click();
  await expect(purge).toHaveCount(0);
  await expect(trashRow).toHaveCount(0);
});
