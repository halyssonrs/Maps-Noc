import { expect, test, type Page } from '@playwright/test';
import { center } from '../src/data';
import type { Inventory } from '../src/inventory';

async function openEquipmentDialog(page: Page) {
  const inventory: Inventory = {
    sites: [{ id: 1, code: 'POP-TESTE', name: 'Vila Fictícia', city: 'Cidade Fictícia', notes: '',
      geometry: { type: 'Point', coordinates: center } }],
    assets: [], ports: [], cables: [], fibers: [], customers: [], services: [], links: [], ctos: [],
    equipment_templates: [], cable_templates: [], backbone: [],
  };
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  const point = await page.evaluate(coordinates => {
    const map = (window as any).__soulMap;
    map.jumpTo({ center: coordinates, zoom: 17 });
    const { x, y } = map.project(coordinates);
    return { x, y };
  }, center);
  await expect.poll(() => page.evaluate(({ x, y }) => (window as any).__soulMap
    .queryRenderedFeatures([x, y]).some((feature: any) => feature.properties.name === 'POP-TESTE'), point)).toBe(true);
  await map.locator('canvas').click({ position: point });
  await page.getByRole('button', { name: 'Novo equipamento', exact: true }).first().click();
  return page.getByRole('dialog', { name: 'Novo equipamento' });
}

test('mantém a janela de equipamento dentro da tela durante o arraste', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 754 });
  const dialog = await openEquipmentDialog(page);
  const initial = (await dialog.boundingBox())!;
  expect(initial.x).toBeCloseTo((1280 - initial.width) / 2, 0);
  expect(initial.y).toBeCloseTo((754 - initial.height) / 2, 0);
  const title = (await dialog.getByRole('heading').boundingBox())!;
  await page.mouse.move(title.x + 10, title.y + 10);
  await page.mouse.down();
  await page.mouse.move(title.x + 80, title.y + 55, { steps: 4 });
  const moved = (await dialog.boundingBox())!;
  expect(moved.x).toBeGreaterThan(initial.x + 50);
  expect(moved.y).toBeGreaterThan(initial.y);
  await page.mouse.move(0, 0, { steps: 6 });
  await page.mouse.up();
  const clamped = (await dialog.boundingBox())!;
  expect(clamped.x).toBeGreaterThanOrEqual(0);
  expect(clamped.y).toBeGreaterThanOrEqual(0);
  await expect(dialog.getByRole('button', { name: 'Cadastrar equipamento' })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Novo equipamento', exact: true }).first()).toBeFocused();
});

test('mantém as ações visíveis e permite rolar os campos em tela curta', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 550 });
  const dialog = await openEquipmentDialog(page);
  await expect(dialog.getByLabel('Código', { exact: true })).toBeInViewport();
  await expect(dialog.getByLabel('Documentação')).not.toBeInViewport();
  await dialog.getByLabel('Documentação').fill('Equipamento fictício');
  await expect(dialog.getByLabel('Documentação')).toBeInViewport();
  await expect(dialog.getByRole('heading')).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Cadastrar equipamento' })).toBeInViewport();
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toHaveCount(0);
});
