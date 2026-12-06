import { expect, test } from '@playwright/test';

test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer a API de inventário com banco descartável.');

test('menu de contexto, confirmação com dependências, lixeira e restauração', async ({ page }) => {
  const suffix = Date.now();
  const sitePoint: [number, number] = [-52.0 - (suffix % 100) / 10000, -20.0 - (suffix % 100) / 10000];
  const rackPoint: [number, number] = [sitePoint[0] + 0.001, sitePoint[1] + 0.0002];
  const switchPoint: [number, number] = [rackPoint[0] + 0.0005, rackPoint[1] + 0.0001];
  const siteCode = `POP-DEL-UI-${suffix}`;
  const rackCode = `RACK-DEL-UI-${suffix}`;
  const switchCode = `SW-DEL-UI-${suffix}`;

  const site = await page.request.post('/api/v1/inventory/sites', {
    data: { code: siteCode, name: 'POP de exclusão', point: sitePoint },
  });
  expect(site.ok(), await site.text()).toBeTruthy();
  const siteId = (await site.json()).id;
  const rack = await page.request.post('/api/v1/inventory/assets', {
    data: { code: rackCode, kind: 'rack', name: 'Rack de exclusão', site_id: siteId, point: rackPoint,
      capacity: 24, slot_count: 24 },
  });
  expect(rack.ok(), await rack.text()).toBeTruthy();
  const rackId = (await rack.json()).id;
  const switchResponse = await page.request.post('/api/v1/inventory/assets', {
    data: { code: switchCode, kind: 'switch', name: 'Switch de exclusão', site_id: siteId,
      point: switchPoint, mount_id: rackId, slot: 1, capacity: 24 },
  });
  expect(switchResponse.ok(), await switchResponse.text()).toBeTruthy();
  const switchId = (await switchResponse.json()).id;

  const box = () => page.getByTestId('map-canvas').boundingBox();

  async function loadAndPosition() {
    await page.goto('/');
    await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
    await page.waitForFunction(({ rackId, switchId, rack: rackCoords }) => {
      const map = (window as any).__soulMap;
      if (!map) return false;
      map.jumpTo({ center: rackCoords, zoom: 18 });
      const rackPoint2D = map.project(rackCoords);
      const rackFound = map.queryRenderedFeatures([rackPoint2D.x, rackPoint2D.y])
        .some((feature: any) => feature.properties?.asset_id === rackId);
      if (!rackFound) return false;
      const sourceFeatures = map.querySourceFeatures('noc-nodes');
      const switchFeature = sourceFeatures.find((feature: any) => feature.properties?.asset_id === switchId);
      if (!switchFeature?.geometry || switchFeature.geometry.type !== 'Point') return false;
      const switchPoint2D = map.project(switchFeature.geometry.coordinates);
      return map.queryRenderedFeatures([switchPoint2D.x, switchPoint2D.y])
        .some((feature: any) => feature.properties?.asset_id === switchId);
    }, { rackId, switchId, rack: rackPoint }, { timeout: 20_000 });
    return page.evaluate(({ rackLng, rackLat, switchId }) => {
      const map = (window as any).__soulMap;
      map.jumpTo({ center: [rackLng, rackLat], zoom: 18 });
      const rack = map.project([rackLng, rackLat]);
      const sourceFeatures = map.querySourceFeatures('noc-nodes');
      const switchFeature = sourceFeatures.find((feature: any) => feature.properties?.asset_id === switchId);
      const switchPosition = map.project(switchFeature.geometry.coordinates);
      return { rack: { x: rack.x, y: rack.y }, switch: { x: switchPosition.x, y: switchPosition.y } };
    }, { rackLng: rackPoint[0], rackLat: rackPoint[1], switchId });
  }

  async function loadRackPosition() {
    await page.goto('/');
    await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
    await page.waitForFunction(({ id, point }) => {
      const map = (window as any).__soulMap;
      if (!map) return false;
      map.jumpTo({ center: point, zoom: 18 });
      const p = map.project(point);
      return map.queryRenderedFeatures([p.x, p.y])
        .some((feature: any) => feature.properties?.asset_id === id);
    }, { id: rackId, point: rackPoint }, { timeout: 20_000 });
    return page.evaluate(({ rackLng, rackLat }) => {
      const map = (window as any).__soulMap;
      map.jumpTo({ center: [rackLng, rackLat], zoom: 18 });
      const rack = map.project([rackLng, rackLat]);
      return { rack: { x: rack.x, y: rack.y } };
    }, { rackLng: rackPoint[0], rackLat: rackPoint[1] });
  }

  async function rightClick(position: { x: number; y: number }) {
    const bounds = await box();
    await page.mouse.click(bounds!.x + position.x, bounds!.y + position.y, { button: 'right' });
  }

  async function openArchive(position: { x: number; y: number }, code: string) {
    await rightClick(position);
    const menu = page.getByRole('menu', { name: 'Menu do elemento' });
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Excluir' }).click();
    const dialog = page.getByRole('dialog', { name: new RegExp(`Arquivar Equipamento ${code}`) });
    await expect(dialog).toBeVisible();
    return dialog;
  }

  // 1. Dependência ativa bloqueia o arquivamento.
  let positions = await loadAndPosition();
  const blocked = await openArchive(positions.rack, rackCode);
  await expect(blocked.getByText(switchCode)).toBeVisible();
  await expect(blocked.getByText(/bloqueante|bloqueado/i).first()).toBeVisible();
  await expect(blocked.getByRole('button', { name: 'Arquivar na lixeira' })).toBeDisabled();
  await blocked.getByRole('button', { name: 'Cancelar' }).click();

  // 2. Edição pelo mesmo menu de contexto.
  await page.reload();
  positions = await loadAndPosition();
  await rightClick(positions.rack);
  const menu = page.getByRole('menu', { name: 'Menu do elemento' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Visualizar' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Editar' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Mover' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Excluir' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Editar' }).click();
  await expect(page.getByText('Editar Rack')).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar edição' }).click();

  // 3. Arquivando a criança, o pai passa a ser arquivável (a definitiva continua bloqueada).
  await page.reload();
  positions = await loadAndPosition();
  const switchArchive = await openArchive(positions.switch, switchCode);
  await expect(switchArchive.getByRole('button', { name: 'Arquivar na lixeira' })).toBeEnabled();
  await switchArchive.getByRole('button', { name: 'Arquivar na lixeira' }).click();
  await expect(page.getByRole('status')).toContainText('Registro arquivado na lixeira');

  await page.reload();
  const parentPositions = await loadRackPosition();
  const parentArchive = await openArchive(parentPositions.rack, rackCode);
  await expect(parentArchive.getByText(switchCode)).toBeVisible();
  await expect(parentArchive.getByRole('button', { name: 'Arquivar na lixeira' })).toBeEnabled();
  await parentArchive.getByRole('button', { name: 'Arquivar na lixeira' }).click();
  await expect(page.getByRole('status')).toContainText('Registro arquivado na lixeira');

  // 4. Lixeira com os dois registros e restauração.
  await page.getByRole('button', { name: 'Lixeira do inventário' }).click();
  const trash = page.getByRole('dialog', { name: 'Lixeira do inventário' });
  await expect(trash).toBeVisible();
  await expect(trash.locator('.trash-item', { hasText: rackCode })).toHaveCount(1);
  await expect(trash.locator('.trash-item', { hasText: switchCode })).toHaveCount(1);
  const rackRow = trash.locator('.trash-item', { hasText: rackCode });
  await rackRow.getByRole('button', { name: 'Restaurar' }).click();
  await expect(trash.getByRole('status').first()).toContainText('restaurado');
  await expect(trash.locator('.trash-item', { hasText: rackCode })).toHaveCount(0);
  await expect(trash.locator('.trash-item', { hasText: switchCode })).toHaveCount(1);
  await trash.locator('.modal-actions button', { hasText: 'Fechar' }).click();
});