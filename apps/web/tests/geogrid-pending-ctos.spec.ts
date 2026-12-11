import { expect, test } from '@playwright/test';

test.skip(!process.env.SOUL_TEST_INVENTORY, 'Requer API com banco descartável.');

test('importa CTO pendente, localiza no mapa e confirma o poste físico', async ({ page, request }, testInfo) => {
  const tag = Date.now();
  const pole = `P-FICTICIO-${tag}`;
  const cto = `CTO-FICTICIA-${tag}`;
  const created = await request.post('/api/v1/inventory/assets', { data: {
    kind: 'pole', code: pole, name: 'Poste fictício', point: [-46.6, -23.5],
  } });
  expect(created.status()).toBe(201);
  const payload = `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>${cto}</name><Point><coordinates>-46.6,-23.5</coordinates></Point></Placemark></Document></kml>`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await panel.getByRole('button', { name: 'Migração', exact: true }).click();
  await panel.getByLabel('Arquivo KML ou KMZ').setInputFiles({ name: 'fixture.kml', mimeType: 'application/vnd.google-earth.kml+xml', buffer: Buffer.from(payload) });
  await panel.getByLabel('Criar ou vincular postes para CTOs e caixas de emenda automaticamente').uncheck();
  await panel.getByRole('checkbox', { name: 'Importar CTOs sem poste como pendentes' }).check();
  await panel.getByRole('button', { name: 'Gerar prévia' }).click();
  await panel.getByRole('button', { name: 'Importar 1 pendente' }).click();
  const list = panel.getByRole('region', { name: 'CTOs pendentes de poste' });
  const row = list.getByRole('article').filter({ hasText: cto });
  await expect(row).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('ctos-pendentes.png') });
  await row.getByRole('button', { name: 'Localizar' }).click();
  await expect(page.getByLabel('Prévia GeoGrid no mapa')).toBeVisible();
  await page.getByRole('button', { name: 'Voltar ao assistente' }).click();
  await row.getByRole('button', { name: 'Vincular poste' }).click();
  await row.getByLabel('Código do poste real').fill(pole);
  await row.getByRole('button', { name: 'Confirmar vínculo' }).click();
  await expect(list.getByRole('status')).toHaveText(`CTO ${cto} vinculada ao poste ${pole}.`);
  await expect(row).toHaveCount(0);
});

test('prepara e vincula postes para CTOs já pendentes em lote', async ({ page }) => {
  const tag = Date.now();
  const payload = Buffer.from(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>CTO-PEND-${tag}</name>
    <Point><coordinates>-38.13,-4.55</coordinates></Point></Placemark></Document></kml>`);
  const base = '/api/v1/inventory/geogrid';
  const params = 'filename=pendente.kml&allow_pending_ctos=true';
  const plan = await (await page.request.post(`${base}/preview?${params}`, { data: payload, headers: {'Content-Type':'application/octet-stream'} })).json();
  const saved = await page.request.post(`${base}/imports?${params}&token=${plan.token}`, { data: payload, headers: {'Content-Type':'application/octet-stream'} });
  expect(saved.status()).toBe(201);
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  await page.getByRole('button', { name: 'Migração', exact: true }).click();
  const list = page.getByRole('region', { name: 'CTOs pendentes de poste' });
  await list.getByRole('button', { name: 'Preparar postes automáticos das CTOs pendentes' }).click();
  const preview = list.getByLabel('Prévia de postes das pendências');
  await expect(preview).toContainText('1 CTO(s) aptas');
  await expect(preview).toContainText('1 novos postes');
  await preview.getByRole('button', { name: 'Confirmar postes automáticos' }).click();
  await expect(list.getByRole('status')).toContainText('1 CTO(s) vinculadas');
});
