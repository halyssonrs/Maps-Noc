import { expect, test } from '@playwright/test';

test('preserva o mapa e totais com 12.000 clientes, sem desenhar assinantes no NOC', async ({ page }) => {
  const customers = Array.from({ length: 12_000 }, (_, id) => ({
    id: id + 1, code: `CLI-FICTICIO-${id}`, name: 'Cliente fictício',
    geometry: { type: 'Point', coordinates: [-38.1 + id / 1e6, -4.5] },
  }));
  const assets = [{
    id: 101, code: 'CTO-FICTICIA', name: 'CTO fictícia', kind: 'cto',
    geometry: { type: 'Point', coordinates: [-38.1, -4.5] },
  }];
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: {
    customers, assets, sites: [], cables: [], fibers: [], ports: [], links: [], ctos: [],
    services: [], backbone: [], equipment_templates: [], cable_templates: [],
  } }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.send(JSON.stringify({
    type: 'snapshot', generated_at: 1787268800, sites: [], olts: [], ports: [], onus: [], ctos: [],
    alarms: [], backbone: [], asset_states: {}, asset_sites: {}, scope_assets: {}, scope_cables: {},
    radius: 'ok', zabbix: { last_success: null, state: 'unavailable' },
    sessions: customers.map(({ id }) => ({ customer_id: id, pon_id: null, state: 'online' })),
  })));
  await page.goto('/');
  const pointCount = () => page.evaluate(async () => {
    const data = await (window as any).__soulMap.getSource('noc-nodes').getData();
    return data.features.length;
  });
  const toggle = page.getByRole('switch', { name: 'Clientes' });
  await expect(toggle).not.toBeChecked();
  await expect.poll(pointCount).toBe(1);
  await expect(toggle.locator('..')).toContainText('12000');
  await toggle.check();
  await expect.poll(pointCount).toBe(12_001);
  await page.getByRole('button', { name: 'Painel NOC' }).click();
  await expect(toggle).toBeDisabled();
  await expect(toggle).not.toBeChecked();
  await expect.poll(pointCount).toBe(1);
});
