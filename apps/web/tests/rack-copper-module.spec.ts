import { expect, test } from '@playwright/test';

test('registra módulo SFP RJ45 e liga switch à RB e a uma interface de energia por cobre', async ({ page }) => {
  const coordinates = [-46.64,-23.55];
  const rec = { site_id: 1, name: '', notes: '', geometry: { type: 'Point', coordinates }, mount_id: 2, template_id: null };
  const sfp = { code: 'ETH-SFP-RJ45', label: 'SFP RJ45 cobre · 10/100/1000 Mb/s', family: 'ETHERNET', form_factor: 'SFP', variant: 'RJ45', commercial: false };
  const copper = (speed: number, module = false) => ({ medium: 'ethernet', speed, mode: null, form: null, connector: 'RJ45', issue: null,
    module, ...(module ? { rates: [0.01, 0.1, 1] } : {}) });
  const empty = { kind: 'optical', direction: 'out', technology: 'GPON', media: 'optic', connector: 'LC/UPC',
    tx_class: null, tx_power_dbm: null, rx_power_dbm: null, min_rx_dbm: null, max_loss_db: null, notes: '',
    revision: 1, zabbix_max_age_seconds: 180, zabbix_item_key: null, zabbix_metric_role: null };
  const inventory = {
    sites: [{ ...rec, id: 1, code: 'POP-RJ45', name: 'POP fictício' }],
    assets: [{ ...rec, id: 2, kind: 'rack', code: 'RK-COBRE', mount_id: null, capacity: 8, slot_count: 8 },
      { ...rec, id: 3, kind: 'switch', code: 'SW', slot: 6 },
      { ...rec, id: 4, kind: 'router', code: 'RB', slot: 4 },
      { ...rec, id: 5, kind: 'equipment', code: 'TESTE-ENERGIA', slot: 2 }],
    ports: [{ ...empty, id: 31, asset_id: 3, label: 'SFP 1', cabling: { medium: 'optical', speed: null, mode: null, form: null, connector: 'LC-UPC', module: false, issue: null }, module_profile_code: '', module_profile_label: '' },
      { ...empty, id: 32, asset_id: 3, label: 'SFP 2', cabling: copper(1, true), module_profile_code: sfp.code, module_profile_label: sfp.label },
      { ...empty, id: 41, asset_id: 4, label: 'ether1', kind: 'ethernet', cabling: copper(1) },
      { ...empty, id: 51, asset_id: 5, label: 'RJ45 MGMT', kind: 'ethernet', cabling: copper(0.1) }],
    links: [] as {id: number; upstream_port_id: number; downstream_port_id: number; cord_model_name: string}[],
    cables: [], fibers: [], customers: [], services: [], ctos: [], backbone: [], cable_templates: [],
    equipment_templates: [1,5,10].map((speed,i) => ({ id: 201+i, kind: 'patch_cord', name: ['Cat5e','Cat6','Cat6A'][i], ports: [{ kind: 'ethernet' },{ kind: 'ethernet' }], cabling: { medium: 'ethernet', speed, mode: null, form: null, a: null, z: null } })),
  };
  await page.route('**/api/v1/inventory', r => r.fulfill({ json: inventory }));
  await page.route('**/api/v1/monitoring/port-states?*', r => r.fulfill({ json: { mode: null, ports: [] } }));
  const detail = () => ({ port: inventory.ports[0], asset: inventory.assets[1], site: inventory.sites[0], history: [], module_profiles: [sfp] });
  await page.route('**/api/v1/ports/31/detail', r => r.fulfill({ json: detail() }));
  await page.route('**/api/v1/ports/31/optical', r => {
    expect(r.request().postDataJSON()).toMatchObject({ module_profile_code: sfp.code, module_form_factor: 'SFP' });
    const p = inventory.ports[0];
    Object.assign(p, { module_profile_code: sfp.code, module_profile_label: sfp.label, cabling: copper(1, true) });
    return r.fulfill({ json: detail() });
  });
  await page.route('**/api/v1/inventory/rack-links', r => {
    const body = r.request().postDataJSON();
    expect(body).toMatchObject({ kind: 'patch', cord_template_id: 201, secondary_dio_port_id: null });
    const ids = [body.upstream_port_id, body.downstream_port_id].sort((a, b) => a - b);
    expect(ids).toEqual(inventory.links.length ? [32,51] : [31,41]);
    inventory.links.push({ ...body, id: 800 + inventory.links.length, cord_model_name: 'Cat5e' });
    return r.fulfill({ status: 201, json: { id: inventory.links.at(-1)!.id } });
  });
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('textbox', { name: 'Buscar endereço ou ativo' }).fill('POP-RJ45');
  await page.getByRole('button', { name: /^POP-RJ45/ }).click();
  await page.getByRole('button', { name: 'Abrir ambiente do POP' }).click();
  await page.getByRole('button', { name: 'Cabeamento', exact: true }).click();
  const board = page.getByRole('region', { name: 'Editor de cabeamento do rack' });
  await board.getByRole('button', { name: 'SW · SFP 1 · sem vínculo' }).click();
  await board.getByRole('button', { name: 'Selecionar módulo óptico' }).click();
  const pane = page.getByLabel('Informações da porta');
  await pane.getByLabel('Perfil do módulo óptico').selectOption(sfp.code);
  await expect(pane.getByLabel('Formato aprovado para a porta')).toHaveValue('SFP');
  await expect(pane.getByLabel('TX (dBm)')).toHaveCount(0);
  await pane.getByRole('button', { name: /Salvar/ }).click();
  await expect(pane.getByText('ETHERNET · COBRE RJ45')).toBeVisible();
  await pane.getByRole('button', { name: 'Fechar detalhes' }).click();
  await board.getByRole('button', { name: 'SW · SFP 1 · sem vínculo' }).click();
  await expect(board.getByLabel('Tipo de cabo')).toHaveValue('ethernet');
  await board.getByRole('button', { name: 'RB · ether1 · sem vínculo' }).click();
  await expect(board.getByLabel('Modelo do cordão')).toHaveValue('201');
  await board.getByRole('button', { name: 'Confirmar ligação' }).click();
  await expect(board.locator('[data-wire-link="800"]')).toBeVisible();
  await board.getByRole('button', { name: 'TESTE-ENERGIA · RJ45 MGMT · sem vínculo' }).click();
  await board.getByRole('button', { name: 'SW · SFP 2 · sem vínculo' }).click();
  await expect(board.getByLabel('Modelo do cordão')).toHaveValue('201');
  await board.getByRole('button', { name: 'Confirmar ligação' }).click();
  await expect(board.locator('[data-wire-link="801"]')).toBeVisible();
  await expect(board.locator('[data-duplex-rx]')).toHaveCount(0);
});
