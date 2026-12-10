import { expect, test } from '@playwright/test';
import { createEquipmentPhotoLookup } from '../src/EquipmentPhoto';
import type { Asset, EquipmentTemplate } from '../src/inventory';

test('mantém vínculo explícito e não adivinha fotos por identidade ambígua', () => {
  const photo = { id: 20, kind: 'olt', vendor: 'Fabricante fictício', model: 'OLT-X', has_image: true } as EquipmentTemplate;
  const withNoPhoto = { ...photo, id: 21, has_image: false };
  const unit = { kind: 'olt', vendor: photo.vendor, model: photo.model, template_id: null } as Asset;
  expect(createEquipmentPhotoLookup([photo])(unit)?.id).toBe(photo.id);
  expect(createEquipmentPhotoLookup([photo, withNoPhoto])(unit)).toBeUndefined();
  expect(createEquipmentPhotoLookup([photo, withNoPhoto])({ ...unit, template_id: 20 })?.id).toBe(20);
  expect(createEquipmentPhotoLookup([photo, withNoPhoto])({ ...unit, template_id: 21 })).toBeUndefined();
  expect(createEquipmentPhotoLookup([photo])({ ...unit, vendor: null })).toBeUndefined();
  expect(createEquipmentPhotoLookup([photo])({ ...unit, kind: 'switch' })).toBeUndefined();
});

test('abre o rack do POP, alterna as faces e mostra a ocupação multi-U do NetBox', async ({ page }, testInfo) => {
  const point = [-46.64, -23.55];
  const record = { name: '', notes: '', site_id: 1, geometry: { type: 'Point', coordinates: point } };
  const vendor = 'Parks de teste';
  const model = 'OLT fictícia 8P';
  const asset = { ...record, mount_id: null, slot: null, vendor: null, model: null, serial_number: null };
  const inventory = {
    sites: [{ ...record, id: 1, code: 'POP-RACK-FICTICIO', name: 'POP de teste' }],
    assets: [
      { ...asset, id: 2, kind: 'rack', code: 'RK-01', capacity: 10, slot_count: 10, name: 'Rack fictício' },
      { ...asset, id: 3, kind: 'olt', code: 'OLT-FRENTE', marker_color: 'blue', vendor, model },
      { ...asset, id: 4, kind: 'olt', code: 'OLT-TRAS', marker_color: 'yellow', vendor, model },
      { ...asset, id: 5, kind: 'server', code: 'SERVIDOR', marker_color: 'purple' },
      { ...asset, id: 6, kind: 'router', code: 'ROTEADOR-0U' },
      { ...asset, id: 7, kind: 'rack', code: 'RK-LOCAL', capacity: 4, slot_count: 4 },
      { ...asset, id: 8, kind: 'switch', code: 'SW-LOCAL', mount_id: 7, slot: 3 },
      { ...asset, id: 9, kind: 'olt', code: 'OLT-LOCAL', mount_id: 7, slot: 2,
        vendor: ' PARKS de teste ', model: 'olt fictícia   8p' },
      { ...asset, id: 10, kind: 'olt', code: 'OLT-VARIANTE', mount_id: 7, slot: 1, vendor, model: 'OLT fictícia 16P' },
    ],
    rack_layouts: [{ rack_id: 2, start_unit: 1, descending: false }],
    rack_placements: [
      { rack_id: 2, asset_id: 3, unit: 2, height: 2, face: 'front', full_depth: false },
      { rack_id: 2, asset_id: 4, unit: 2, height: 2, face: 'rear', full_depth: false },
      { rack_id: 2, asset_id: 5, unit: 5.5, height: 1.5, face: 'front', full_depth: true },
      { rack_id: 2, asset_id: 6, unit: null, height: 0, face: null, full_depth: false },
    ],
    cables: [], fibers: [], ports: [], customers: [], services: [], links: [], ctos: [], backbone: [],
    equipment_templates: [{ id: 20, name: model, kind: 'olt', vendor, model, has_image: true }], cable_templates: [],
  };
  // NetBox devices often share the POP coordinates. The house must still open the POP.
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/inventory/catalog/equipment/20/image', route => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6TQAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(point => (window as any).__soulMap.jumpTo({ center: point, zoom: 17 }), point);
  await expect.poll(() => page.evaluate(point => {
    const map = (window as any).__soulMap;
    return map.queryRenderedFeatures(map.project(point), { layers: ['noc-pop-site', 'noc-marker'] })[0]?.properties.name === 'POP-RACK-FICTICIO';
  }, point)).toBe(true);
  await map.locator('canvas').click();
  const elevation = page.getByRole('region', { name: 'Elevação do rack NetBox' });
  await expect(elevation.getByRole('button', { name: 'Rack 3D' })).toHaveAttribute('aria-pressed', 'true');
  const rotation = elevation.getByRole('slider', { name: 'Girar rack' });
  await rotation.focus();
  await rotation.press('End');
  await expect(rotation).toHaveValue('38');
  await page.screenshot({ path: testInfo.outputPath('rack-3d.png') });
  await elevation.getByRole('button', { name: 'Elevação 2D' }).click();
  await expect(rotation).toHaveCount(0);
  const front = elevation.getByRole('region', { name: 'Vista frontal do rack' });
  const card = front.getByRole('button', { name: 'OLT-FRENTE · NetBox · U2 · 2U' });
  await expect(card).toBeVisible();
  await expect(card.locator('img')).toHaveJSProperty('naturalWidth', 1);
  await expect(card.locator('img')).toHaveAttribute('src', '/api/v1/inventory/catalog/equipment/20/image');
  const bounds = await card.boundingBox();
  expect(bounds?.height).toBe(68);
  await expect(front.getByRole('button', { name: /OLT-TRAS/ })).toHaveCount(0);
  await expect(elevation.getByRole('button', { name: 'ROTEADOR-0U · 0U' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('frente-netbox.png') });

  await elevation.getByRole('button', { name: 'Traseira', exact: true }).click();
  const rear = elevation.getByRole('region', { name: 'Vista traseira do rack' });
  const rearOlt = rear.getByRole('button', { name: 'OLT-TRAS · NetBox · U2 · 2U' });
  await expect(rearOlt).toBeVisible();
  await expect(rearOlt.locator('img')).toHaveCount(0);
  await expect(rear.getByRole('button', { name: 'SERVIDOR · Ocupado pela outra face · U5,5 · 1,5U' })).toBeVisible();
  await expect(rear.getByRole('button', { name: /OLT-FRENTE/ })).toHaveCount(0);

  await page.getByRole('button', { name: /^RK-LOCAL/ }).first().click();
  const local = page.getByRole('region', { name: 'Elevação do rack local' });
  await expect(local.getByRole('button', { name: 'Rack 3D' })).toHaveAttribute('aria-pressed', 'true');
  const localSwitch = local.getByRole('button', { name: 'SW-LOCAL · Local · U3 · 1U' });
  await expect(localSwitch).toBeVisible();
  await expect(local.getByRole('button', { name: /^OLT-LOCAL ·/ }).locator('img'))
    .toHaveAttribute('src', '/api/v1/inventory/catalog/equipment/20/image');
  await expect(local.getByRole('button', { name: /^OLT-VARIANTE ·/ }).locator('img')).toHaveCount(0);
  await localSwitch.click();
  await page.screenshot({ path: testInfo.outputPath('rack-local-3d.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(local.getByRole('slider', { name: 'Girar rack' })).toBeVisible();
  await expect(localSwitch).toBeVisible();
  await page.getByRole('button', { name: 'Portas', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Portas de SW-LOCAL' })).toBeVisible();
});
