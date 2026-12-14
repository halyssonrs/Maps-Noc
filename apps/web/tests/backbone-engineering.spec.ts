import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

function link(id: number, name: string, a: number, z: number, capacity: number) {
  function point(device: number, port: number) {
    return { port_id: port, port_label: `ETH-${port}`, asset_id: device, asset_code: `RTR-${device}`,
      site_id: device === 6 ? 2 : device, site_code: `POP-${device === 6 ? 2 : device}` };
  }
  return { id, code: name, capacity_bps: capacity * 1e9, a: point(a, id * 2), z: point(z, id * 2 + 1) };
}

const links = [
  link(1, 'AB-1', 1, 2, 100), link(2, 'BC', 2, 3, 40), link(3, 'CA', 3, 1, 40),
  link(4, 'CD', 3, 4, 10), link(5, 'AB-2', 1, 2, 100),
  // RTR-6 shares POP-2 with RTR-2 but no registered trunk joins them.
  link(6, 'BE-SEM-TRONCO', 6, 5, 100),
];

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/inventory/backbone-topology', route => {
    expect(route.request().method()).toBe('GET');
    return route.fulfill({ json: { links } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Engenharia', exact: true }).click();
  await page.getByRole('button', { name: 'Backbone e contingência', exact: true }).click();
  await page.getByRole('button', { name: 'Carregar enlaces cadastrados' }).click();
  await page.getByLabel('Equipamento de saída principal').selectOption('1');
});

test('anel preserva caminho, ramal isola POP, e carga de contingência não é inferida', async ({ page }) => {
  const failure = page.getByLabel('Simular queda de');
  const impact = page.getByRole('region', { name: 'Impacto simulado no backbone' });
  await failure.selectOption('link-1');
  await expect(impact).toContainText('Há caminho físico alternativo');
  await expect(impact).toContainText('0 POP(s) sem caminho');
  await expect(impact).toContainText('2 equipamento(s) já sem caminho');
  await expect(page.getByRole('img', { name: /Diagrama esquemático/ })).toBeVisible();
  const next = page.getByLabel('Próximo enlace da rota');
  await next.selectOption('link-3');
  await next.selectOption('link-2');
  await expect(page.getByRole('status').filter({ hasText: 'Capacidade indeterminada' })).toBeVisible();
  await page.getByLabel('Tráfego redirecionado (Gb/s)').fill('25');
  await page.getByLabel('Carga base em CA (Gb/s)').fill('25');
  await page.getByLabel('Carga base em BC (Gb/s)').fill('5');
  await expect(page.getByRole('status').filter({ hasText: 'Capacidade insuficiente' })).toBeVisible();
  await page.getByLabel('Tráfego redirecionado (Gb/s)').fill('5');
  await expect(page.getByRole('status').filter({ hasText: 'Capacidade nominal suficiente' })).toBeVisible();
  await page.getByLabel('Sentido em análise').selectOption('z-a');
  await expect(page.getByRole('status').filter({ hasText: 'Z → A · Capacidade indeterminada' })).toBeVisible();
  await expect(page.getByLabel('Carga base em CA (Gb/s)')).toHaveValue('');
  await failure.selectOption('link-4');
  await expect(impact).toContainText('1 POP(s) sem caminho');
  await expect(impact).toContainText('POP-4: perdeu caminho');
  await page.getByLabel('Equipamento de saída secundário (opcional)').selectOption('4');
  await expect(impact).toContainText('0 POP(s) sem caminho');
});

test('declara LACP em ramais idênticos; queda de um membro preserva metade da capacidade', async ({ page }) => {
  await page.getByText('Grupos LACP declarados · 0').click();
  await page.getByLabel('Nome do grupo LACP').fill('Agregado piloto');
  const nextMember = page.getByLabel('Adicionar membro LACP');
  await nextMember.selectOption('1');
  await expect(nextMember.locator('option')).toHaveCount(2);
  await nextMember.selectOption('5');
  await page.getByRole('button', { name: 'Usar grupo no cenário' }).click();
  await page.getByLabel('Simular queda de').selectOption('member:1');
  const impact = page.getByRole('region', { name: 'Impacto simulado no backbone' });
  await expect(impact).toContainText('Capacidade LACP no cenário: 100 de 200 Gb/s com 1 membro(s).');
  await expect(impact).toContainText('0 POP(s) sem caminho');
  await page.getByLabel('Próximo enlace da rota').selectOption('lacp-1-5');
  await page.getByLabel('Tráfego redirecionado (Gb/s)').fill('30');
  await page.getByLabel('Carga base em Agregado piloto (Gb/s)').fill('80');
  await expect(page.getByRole('status').filter({ hasText: 'Capacidade insuficiente' })).toBeVisible();
  if (process.env.SOUL_BACKBONE_SCREENSHOT) await page.screenshot({ path: process.env.SOUL_BACKBONE_SCREENSHOT });
});

test('salva o cenário local e só reabre se a topologia ainda for a mesma', async ({ page }) => {
  const failure = page.getByLabel('Simular queda de');
  await failure.selectOption('link-4');
  await page.getByText('Salvar ou recuperar cenário').click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar cenário JSON' }).click();
  const saved = await readFile(await (await downloaded).path(), 'utf8');
  await failure.selectOption('link-1');
  const importer = page.getByLabel('Importar cenário JSON');
  await importer.setInputFiles({ name: 'cenario.json', mimeType: 'application/json', buffer: Buffer.from(saved) });
  await expect(failure).toHaveValue('link-4');
  const different = { ...JSON.parse(saved), topology: 'outra topologia' };
  await importer.setInputFiles({ name: 'outro.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(different)) });
  await expect(page.getByRole('alert').filter({ hasText: 'O cenário anterior foi preservado.' })).toBeVisible();
  await expect(failure).toHaveValue('link-4');
});

test('o formulário cabe na largura do celular', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.getByLabel('Simular queda de').selectOption('link-4');
  const section = page.getByRole('region', { name: 'Engenharia de backbone', exact: true });
  expect(await section.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});
