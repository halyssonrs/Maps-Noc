import { expect, test } from '@playwright/test';

test('audita a documentação por categoria sem confundir reserva com falha', async ({ page }) => {
  const received: URL[] = [];
  await page.route('**/api/v1/inventory/topology-audit?**', async route => {
    const url = new URL(route.request().url());
    received.push(url);
    const reserved = url.searchParams.get('state') === 'reserved';
    await route.fulfill({ json: {
      counts: {
        cto: { review: 1, free: 0, reserved: 0, maintenance: 0 },
        cable: { review: 0, free: 0, reserved: 0, maintenance: 0 },
        fiber: { review: 0, free: 1, reserved: 1, maintenance: 0 },
        port: { review: 0, free: 1, reserved: 0, maintenance: 0 },
      },
      coverage: { assets: 2, ports: 2, cables: 1, fibers: 2 },
      total: 1,
      next_offset: null,
      items: reserved
        ? [{ category: 'fiber', state: 'reserved', id: 17, label: 'CAB-TESTE · Fibra 2', detail: 'Fibra marcada em reserva.', reason: 'reserved', parent_id: 3 }]
        : [{ category: 'cto', state: 'review', id: 25, label: 'CTO-SEM-PON', detail: 'Nenhum caminho documentado de uma saída PON.', reason: 'no_documented_feed', parent_id: null }],
    } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC', exact: true }).click();
  expect(received).toHaveLength(0);
  await page.getByRole('button', { name: 'Auditoria da rede', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Auditoria de topologia' });
  await expect(panel.getByText('CTO-SEM-PON', { exact: true })).toBeVisible();
  await expect(panel.getByText(/não é evidência de rompimento/)).toBeVisible();
  await panel.getByLabel('Categoria da auditoria').selectOption('fiber');
  await panel.getByLabel('Estado documental').selectOption('reserved');
  await expect(panel.getByText('CAB-TESTE · Fibra 2', { exact: true })).toBeVisible();
  expect(received.at(-1)?.searchParams.get('category')).toBe('fiber');
  expect(received.at(-1)?.searchParams.get('state')).toBe('reserved');
  await expect(panel.getByText('CTO-SEM-PON', { exact: true })).toHaveCount(0);
});
