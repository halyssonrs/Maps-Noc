import { expect, test } from '@playwright/test';

test.skip(!process.env.SOUL_TEST_INVENTORY, 'Requer a API de inventário com banco descartável e dados fictícios.');
test.describe.configure({ mode: 'serial' });

test('consulta o caminho por splitter e CTO e edita a documentação de um poste', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await expect(panel.getByRole('button', { name: 'Novo cadastro' })).toBeVisible();
  await panel.getByLabel('Categoria').selectOption('cto');
  await expect(panel.getByText('1 ocupada', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Caminho óptico', exact: true }).click();
  await panel.getByRole('combobox', { name: 'Cliente', exact: true }).selectOption({ label: 'Cliente Aurora · CLI-DEMO-01' });
  await panel.getByRole('button', { name: 'Rastrear caminho' }).click();
  await expect(panel.getByRole('status')).toHaveText('Caminho completo · ACS-DEMO-01');
  await expect(panel.getByRole('list').getByRole('listitem')).toHaveCount(7);
  for (const code of ['OLT-HW-01', 'SPLIT-N1', 'SPLIT-N2', 'CEO-DEMO-01', 'CTO-DEMO-01', 'ONT-DEMO-01']) {
    await expect(panel.getByRole('list').getByText(code, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Limpar caminho óptico' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('caminho-optico.png') });

  await panel.getByRole('button', { name: 'Cadastro', exact: true }).click();
  await panel.getByLabel('Categoria').selectOption('pole');
  const code = `POSTE-UI-${Date.now()}`;
  await panel.getByRole('button', { name: 'Novo cadastro' }).click();
  await panel.getByLabel('Código', { exact: true }).fill(code);
  await panel.getByLabel('Nome', { exact: true }).fill('Poste de validação');
  await panel.getByRole('button', { name: 'Selecionar coordenadas no mapa' }).click();
  const canvas = page.getByTestId('map-canvas').locator('canvas');
  const bounds = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: bounds.width * 0.4, y: bounds.height * 0.55 } });
  await expect(panel.getByLabel('Longitude')).not.toHaveValue('');
  await panel.getByLabel('Longitude').fill('-46.601');
  await panel.getByLabel('Latitude').fill('-23.551');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await panel.getByRole('button', { name: `Editar ${code}` }).click();
  await panel.getByLabel('Longitude').fill('-46.602');
  await panel.getByLabel('Documentação', { exact: true }).fill('Etiqueta fictícia atualizada no teste.');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  await expect(panel.getByText('Etiqueta fictícia atualizada no teste.')).toBeVisible();
  await panel.getByRole('button', { name: `Editar ${code}` }).click();
  await expect(panel.getByLabel('Longitude')).toHaveValue('-46.602');
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Exportar documentação' }).click();
  expect((await download).suggestedFilename()).toBe('inventario-ftth.json');
});

test('cria um equipamento por modelo e lança um cabo pelo mapa', async ({ page }, testInfo) => {
  await page.goto('/');
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Inventário georreferenciado' });
  await panel.getByRole('button', { name: 'Catálogo', exact: true }).click();
  await panel.getByRole('button', { name: 'Novo modelo' }).click();
  const model = `OLT catálogo ${Date.now()}`;
  const modelCode = `EQ-UI-${Date.now()}`;
  await panel.getByRole('textbox', { name: 'Código do modelo' }).fill(modelCode);
  await panel.getByRole('textbox', { name: 'Nome no catálogo' }).fill(model);
  await panel.getByRole('textbox', { name: 'Fabricante', exact: true }).fill('Fabricante fictício');
  await panel.getByRole('textbox', { name: 'Modelo de fábrica' }).fill(model);
  await panel.getByRole('spinbutton', { name: 'Portas PON' }).fill('2');
  await panel.getByRole('button', { name: 'Salvar modelo' }).click();
  await expect(panel.getByText('Modelo cadastrado.')).toBeVisible();
  await panel.getByRole('textbox', { name: 'Pesquisar código, fabricante ou modelo' }).fill(modelCode.toLowerCase());
  await expect(panel.getByRole('article').filter({ hasText: modelCode })).toHaveCount(1);

  await panel.getByRole('button', { name: 'Cadastro', exact: true }).click();
  await panel.getByRole('combobox', { name: 'Categoria', exact: true }).selectOption('olt');
  await panel.getByRole('button', { name: 'Novo cadastro' }).click();
  await panel.getByRole('combobox', { name: 'Modelo do catálogo' }).selectOption({ label: modelCode + ' · ' + model });
  const equipment = `OLT-UI-${Date.now()}`;
  await panel.getByRole('textbox', { name: 'Código', exact: true }).fill(equipment);
  await panel.getByRole('textbox', { name: 'Nome', exact: true }).fill('OLT do catálogo');
  await panel.getByRole('textbox', { name: 'Longitude' }).fill('-46.610');
  await panel.getByRole('textbox', { name: 'Latitude' }).fill('-23.550');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  const item = panel.getByRole('article').filter({ hasText: equipment });
  await item.getByText('Ficha de equipamento', { exact: true }).click();
  await expect(item.getByRole('list', { name: 'Portas do equipamento' }).getByRole('listitem')).toHaveCount(2);

  await panel.getByRole('combobox', { name: 'Categoria', exact: true }).selectOption('cable');
  await panel.getByRole('button', { name: 'Novo cadastro' }).click();
  const cableModel = panel.getByRole('combobox', { name: 'Modelo do catálogo' });
  const option = cableModel.getByRole('option', { name: /ASU demo · 12 FO$/ });
  await cableModel.selectOption((await option.getAttribute('value'))!);
  const cable = `CABO-UI-${Date.now()}`;
  await panel.getByRole('textbox', { name: 'Código', exact: true }).fill(cable);
  await panel.getByRole('textbox', { name: 'Nome', exact: true }).fill('Cabo lançado pelo mapa');
  await panel.getByRole('button', { name: 'Traçar cabo no mapa' }).click();
  const canvas = page.getByTestId('map-canvas').locator('canvas');
  const bounds = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: bounds.width * .35, y: bounds.height * .45 } });
  await canvas.click({ position: { x: bounds.width * .5, y: bounds.height * .57 } });
  await expect(page.getByRole('region', { name: 'Traçado do cabo' }).getByLabel('Comprimento do cabo')).not.toHaveText('0 m');
  await page.getByRole('button', { name: 'Aplicar traçado' }).click();
  await panel.getByRole('spinbutton', { name: 'Reserva técnica (m)' }).fill('25');
  await panel.getByRole('button', { name: 'Salvar cadastro' }).click();
  const cableItem = panel.getByRole('article').filter({ hasText: cable });
  await cableItem.getByText('Ficha de cabo', { exact: true }).click();
  await expect(cableItem.getByText('Tubo 2', { exact: true })).toBeVisible();
  await expect(cableItem.getByText('Fibra 12', { exact: true })).toBeVisible();
  await expect(cableItem.getByText(/reserva 25 m/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('cadastro-tecnico.png') });
});
