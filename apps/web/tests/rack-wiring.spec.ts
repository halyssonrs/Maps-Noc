import { expect, test } from '@playwright/test';

test('mostra a prévia no rack, salva só sob confirmação e desenha o cordão real', async ({ page }, testInfo) => {
  const coordinates = [-46.64, -23.55];
  const record = { name: '', notes: '', site_id: 1, geometry: { type: 'Point', coordinates } };
  const asset = { ...record, mount_id: null, slot: null, vendor: null, model: null };
  const links: Record<string, unknown>[] = [];
  const inventory = {
    sites: [{ ...record, id: 1, name: 'POP de teste', code: 'POP-CORDOES' }],
    assets: [
      { ...asset, id: 2, name: 'Rack', kind: 'rack', code: 'RK-01', capacity: 10, slot_count: 10 },
      { ...asset, id: 3, kind: 'olt', code: 'OLT-TESTE', mount_id: 2, slot: 8 },
      { ...asset, id: 4, kind: 'dio', code: 'DIO-TESTE', mount_id: 2, slot: 4 },
      { ...asset, id: 5, kind: 'switch', code: 'SW-TESTE', mount_id: 2, slot: 1 },
      { ...asset, id: 6, kind: 'router', code: 'MIKROTIK-TESTE', mount_id: 2, slot: 2 },
      { ...asset, id: 7, kind: 'switch', code: 'SW-TESTE-B', mount_id: 2, slot: 3 },
      { ...asset, id: 8, kind: 'server', code: 'SERVIDOR-TESTE', mount_id: 2, slot: 5 },
      { ...asset, id: 9, kind: 'equipment', code: 'EQUIPAMENTO-TESTE', mount_id: 2, slot: 6 },
      { ...asset, id: 10, kind: 'router', code: 'ROTEADOR-TESTE-B', mount_id: 2, slot: 7 },
    ],
    ports: [
      { id: 10, asset_id: 3, label: 'PON 1', kind: 'pon', direction: 'out' },
      { id: 11, asset_id: 3, label: 'PON 2', kind: 'pon', direction: 'out' },
      { id: 12, asset_id: 4, label: 'Frente 01', kind: 'optical', direction: 'in' },
      { id: 13, asset_id: 5, label: 'RJ45 1', kind: 'ethernet', direction: 'in' },
      { id: 14, asset_id: 5, label: 'SFP 1', kind: 'optical', direction: 'in' },
      { id: 15, asset_id: 3, label: 'Uplink 1', kind: 'optical', direction: 'out' },
      { id: 16, asset_id: 5, label: 'SFP 2', kind: 'optical', direction: 'out' },
      { id: 17, asset_id: 4, label: 'Frente 02', kind: 'optical', direction: 'in' },
      { id: 18, asset_id: 6, label: 'Ether 1', kind: 'ethernet', direction: 'in' },
      { id: 19, asset_id: 5, label: 'SFP 3', kind: 'optical', direction: 'out' },
      { id: 20, asset_id: 6, label: 'SFP 1', kind: 'optical', direction: 'in' },
      { id: 21, asset_id: 5, label: '100GE0/0/1', kind: 'optical', direction: 'out', module_profile_label:'QSFP28 100G LR4' },
      { id: 22, asset_id: 7, label: '100GE0/0/1', kind: 'optical', direction: 'out', module_profile_label:'QSFP28 100G LR4' },
      { id: 23, asset_id: 5, label: 'RJ45 2', kind: 'ethernet', direction: 'out' },
      { id: 24, asset_id: 7, label: 'RJ45 1', kind: 'ethernet', direction: 'out' },
      { id: 25, asset_id: 5, label: '100GE0/0/2', kind: 'optical', direction: 'out' },
      { id: 26, asset_id: 6, label: 'SFP 2', kind: 'optical', direction: 'out' },
      { id: 27, asset_id: 8, label: 'SFP 1', kind: 'optical', direction: 'out' },
      { id: 28, asset_id: 8, label: 'Ether 1', kind: 'ethernet', direction: 'out' },
      { id: 29, asset_id: 9, label: 'LAN 1', kind: 'ethernet', direction: 'out' },
      { id: 30, asset_id: 10, label: 'Ether 1', kind: 'ethernet', direction: 'out' },
      { id: 31, asset_id: 6, label: 'Ether 2', kind: 'ethernet', direction: 'out' },
    ],
    cables: [], cable_templates: [], fibers: [], links, customers: [], services: [], ctos: [], backbone: [],
    equipment_templates: [{ id: 40, code: 'COR-FICTICIO', name: 'Cordão OS2 SC-APC', kind: 'patch_cord',
      ports: [{ kind: 'optical', direction: 'in' }, { kind: 'optical', direction: 'out' }] },
      { id: 41, code: 'COR-FICTICIO-LC', name: 'Cordão OS2 LC-UPC duplex', kind: 'patch_cord',
        ports: [{kind:'optical',direction:'in'},{kind:'optical',direction:'out'}] }],
  };
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/inventory/rack-links', async route => {
    expect(route.request().method()).toBe('POST');
    const payload = route.request().postDataJSON();
    const [up, down, model, notes] = [
      [10, 12, 40, 'Cordão 2 m'], [15, 14, 40, ''], [16, 17, 40, ''],
      [19, 20, 40, ''], [13, 18, null, ''], [21, 22, 41, ''], [23, 24, null, ''], [26, 27, 41, ''], [28, 29, null, ''], [30, 31, null, ''],
    ][links.length];
    expect(payload).toMatchObject({ kind: 'patch', upstream_port_id: up, downstream_port_id: down, cord_template_id: model,
      fiber_id: null, notes });
    const id = 77 + links.length;
    links.push({ id, ...payload, cord_model_name: model===41 ? 'Cordão OS2 LC-UPC duplex' : model ? 'Cordão OS2 SC-APC' : null });
    await route.fulfill({ status: 201, json: { id } });
  });
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(center => (window as any).__soulMap.jumpTo({ center, zoom: 17 }), coordinates);
  await expect.poll(() => page.evaluate(p => {
    const instance = (window as any).__soulMap;
    return instance.queryRenderedFeatures(instance.project(p), { layers: ['noc-pop-site', 'noc-marker'] })[0]?.properties.name === 'POP-CORDOES';
  }, coordinates)).toBe(true);
  await map.locator('canvas').click();
  await page.getByRole('button', { name: 'Cabeamento', exact: true }).click();
  const board = page.getByRole('region', { name: 'Editor de cabeamento do rack' });
  await board.getByLabel('Buscar modelo').fill('SC-APC');
  await board.getByLabel('Modelo do cordão').selectOption('40');
  const from = board.getByRole('button', { name: 'OLT-TESTE · PON 1 · sem vínculo' });
  const to = board.getByRole('button', { name: 'DIO-TESTE · Frente 01 · sem vínculo' });
  await from.click();
  await board.getByRole('button', { name: 'SW-TESTE · RJ45 1 · sem vínculo', exact:true }).click();
  await expect(board.getByRole('alert')).toContainText('não é compatível');
  await expect(board.getByRole('button', { name: 'Confirmar ligação' })).toBeDisabled();
  await to.click();
  await expect(board.locator('path[data-wire-draft]')).toBeVisible();
  expect(links).toHaveLength(0);
  await board.getByRole('button', { name: 'Limpar seleção' }).click();
  await expect(board.locator('path[data-wire-draft]')).toHaveCount(0);
  await from.click();
  await to.click();
  await board.getByLabel('Documentação opcional').fill('Cordão 2 m');
  await board.getByRole('button', { name: 'Confirmar ligação' }).click();
  await expect(board).toContainText('Ligação registrada no inventário.');
  await expect(board.locator('path[data-wire-link="77"]')).toBeVisible();
  await expect(board).toContainText('Cordão OS2 SC-APC');
  for (const [index, [first, second]] of [
    ['SW-TESTE · SFP 1', 'OLT-TESTE · Uplink 1'],
    ['SW-TESTE · SFP 2', 'DIO-TESTE · Frente 02'],
    ['SW-TESTE · SFP 3', 'MIKROTIK-TESTE · SFP 1'],
    ['SW-TESTE · RJ45 1', 'MIKROTIK-TESTE · Ether 1'],
  ].entries()) {
    if (index === 3) await board.getByLabel('Tipo de cabo').selectOption('ethernet');
    else await board.getByLabel('Modelo do cordão').selectOption('40');
    await board.getByRole('button', { name: `${first} · sem vínculo` }).click();
    if (index === 0) {
      await board.getByRole('button', { name: 'OLT-TESTE · PON 2 · sem vínculo' }).click();
      await expect(board.getByRole('alert')).toContainText('não é compatível');
    }
    await board.getByRole('button', { name: `${second} · sem vínculo` }).click();
    await expect(board.locator('path[data-wire-draft]')).toBeVisible();
    await board.getByRole('button', { name: 'Confirmar ligação' }).click();
    await expect(board.locator(`path[data-wire-link="${78 + index}"]`)).toBeVisible();
  }
  await expect(board.getByRole('group', {name:'Pontas do cordão'})).toContainText('MIKROTIK-TESTE · Ether 1');
  // Same-kind switches with generated "out" ports remain bidirectional.
  await board.getByLabel('Tipo de cabo').selectOption('optical');
  await board.getByLabel('Buscar modelo').fill('LC-UPC');
  await board.getByLabel('Modelo do cordão').selectOption('41');
  const firstSwitch=board.getByRole('button',{name:'SW-TESTE · 100GE0/0/1 · sem vínculo',exact:true});
  const secondSwitch=board.getByRole('button',{name:'SW-TESTE-B · 100GE0/0/1 · sem vínculo',exact:true});
  await firstSwitch.click();
  await board.getByRole('button',{name:'SW-TESTE · 100GE0/0/2 · sem vínculo',exact:true}).click();
  await expect(board.getByRole('alert')).toContainText('não é compatível');
  await expect(board.getByRole('button',{name:'Confirmar ligação'})).toBeDisabled();
  await secondSwitch.click();
  await expect(board.locator('path[data-wire-draft]')).toBeVisible();
  expect(links).toHaveLength(5);
  await board.getByRole('button',{name:'Confirmar ligação'}).click();
  await expect(board.locator('path[data-wire-link="82"]')).toBeVisible();
  await expect(board.getByRole('button',{name:'SW-TESTE-B · 100GE0/0/1 · vinculada',exact:true})).toBeVisible();
  await board.getByLabel('Tipo de cabo').selectOption('ethernet');
  await board.getByRole('button',{name:'SW-TESTE-B · RJ45 1 · sem vínculo',exact:true}).click();
  await board.getByRole('button',{name:'SW-TESTE · RJ45 2 · sem vínculo',exact:true}).click();
  await board.getByRole('button',{name:'Confirmar ligação'}).click();
  await expect(board.locator('path[data-wire-link="83"]')).toBeVisible();
  expect(links).toHaveLength(7);
  await expect(board.getByRole('group', {name:'Pontas do cordão'})).toContainText('SW-TESTE · RJ45 2');
  const additional = [
    ['optical','MIKROTIK-TESTE · SFP 2','SERVIDOR-TESTE · SFP 1'],
    ['ethernet','SERVIDOR-TESTE · Ether 1','EQUIPAMENTO-TESTE · LAN 1'],
    ['ethernet','MIKROTIK-TESTE · Ether 2','ROTEADOR-TESTE-B · Ether 1'],
  ];
  for(const [i,[medium,first,second]] of additional.entries()){
    await board.getByLabel('Tipo de cabo').selectOption(medium);
    if(medium==='optical')await board.getByLabel('Modelo do cordão').selectOption('41');
    await board.getByRole('button',{name:first+' · sem vínculo',exact:true}).click();
    await board.getByRole('button',{name:second+' · sem vínculo',exact:true}).click();
    await expect(board.locator('path[data-wire-draft]')).toBeVisible();
    await board.getByRole('button',{name:'Confirmar ligação'}).click();
    await expect(board.locator(`path[data-wire-link="${84+i}"]`)).toBeVisible();
  }
  expect(links).toHaveLength(10);
  await board.screenshot({ path: testInfo.outputPath('rack-cabeamento.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(board.getByRole('button', { name: /OLT-TESTE · PON 1 · vinculada/ })).toBeVisible();
  await page.getByRole('button', { name: 'Traseira', exact: true }).click();
  await expect(board.locator('path[data-wire-link]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Esquema óptico', exact: true }).click();
  await expect(page.locator('path[data-edge="edge:77"]')).toHaveCount(1);
});
