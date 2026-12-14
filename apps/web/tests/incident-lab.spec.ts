import { expect, test } from '@playwright/test';

test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API descartável para cálculo real do cenário.');

test('reproduz queda parcial, bloqueio de recuperação e prévias sem envio na interface', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const labRequests: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/incidents/lab')) labRequests.push(request.method());
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC', exact: true }).click();
  await page.getByRole('button', { name: 'Laboratório de incidentes' }).click();
  expect(labRequests).toEqual([]);
  const lab = page.getByRole('region', { name: 'Laboratório de incidentes' });
  await expect(lab).toContainText('Dados fictícios');
  await lab.getByRole('button', { name: 'Iniciar reprodução' }).click();
  await expect(lab).toContainText('Resultado corresponde ao esperado.');
  await expect(lab.getByRole('region', { name: 'Resultado observado' })).toContainText('Confiança: Média');
  await expect(lab.getByRole('list', { name: 'Ramais e CTOs fictícios' }).getByText('Cabo suspeito')).toBeVisible();
  const preview = lab.getByRole('region', { name: 'Prévia de Telegram' });
  await expect(preview).toContainText('PON parcialmente afetada');
  await expect(preview).toContainText('2 de 6 clientes');
  await page.screenshot({ path: testInfo.outputPath('laboratorio-mobile.png') });
  await lab.getByRole('button', { name: 'Próxima etapa' }).click();
  await expect(preview).toContainText('incidente ainda está aberto');
  await expect(lab.getByRole('region', { name: 'Resultado observado' })).toContainText('Ainda faltam sessões');
  await lab.getByRole('button', { name: 'Próxima etapa' }).click();
  await expect(preview).toContainText('Conectividade recuperada');
  await expect(preview).toContainText('0 de 6 clientes');
  await expect(lab.getByRole('button', { name: 'Próxima etapa' })).toBeDisabled();
  await lab.getByLabel('Cenário').selectOption('no-radius');
  await expect(preview).toHaveCount(0);
  await lab.getByRole('button', { name: 'Iniciar reprodução' }).click();
  await expect(preview).toContainText('quantidade offline não confirmada');
  await expect(lab.getByRole('region', { name: 'Resultado observado' })).toContainText('Trechos suspeitos: nenhum indicado');
  expect(labRequests).toEqual(['GET', 'GET']);
  expect(await lab.evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(390);
});
