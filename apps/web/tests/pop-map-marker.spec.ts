import { expect, test } from '@playwright/test';

test('separa a casinha do POP do chassi da OLT e abre o POP ao clicar', async ({ page }, testInfo) => {
  const pop = [-46.612, -23.55], olt = [-46.609, -23.55];
  const site = { id: 1, code: 'POP-FICTICIO', name: 'POP de teste', notes: '',
    geometry: { type: 'Point', coordinates: pop } };
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: {
    sites: [site],
    assets: [{ ...site, id: 2, kind: 'olt', code: 'OLT-FICTICIA', name: 'OLT de teste', site_id: 1,
      model: 'MA5800-X2', geometry: { type: 'Point', coordinates: olt } }],
    cables: [], fibers: [], ports: [], customers: [], services: [], links: [], ctos: [], backbone: [],
    equipment_templates: [], cable_templates: [],
  } }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('switch', { name: 'Agrupar marcadores' }).uncheck();
  const map = page.getByTestId('map-canvas');
  await expect(map).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(() => (window as any).__soulMap.jumpTo({ center: [-46.6105, -23.55], zoom: 16.7 }));
  await expect.poll(() => page.evaluate(({ pop, olt }) => {
    const map = (window as any).__soulMap;
    return [pop, olt].map((point, index) => {
      const wanted = index === 0 ? 'POP-FICTICIO' : 'OLT-FICTICIA';
      const feature = map.queryRenderedFeatures(map.project(point), { layers: ['noc-pop-site', 'noc-marker'] })
        .find((item: any) => item.properties.name === wanted);
      const sprite = feature?.properties.marker_icon ?? feature?.properties.kind;
      return sprite && map.hasImage(sprite) ? sprite : null;
    });
  }, { pop, olt })).toEqual(['pop', 'hw:olt:rack:default']);
  await page.screenshot({ path: testInfo.outputPath('pop-casinha.png') });
  const position = await page.evaluate(point => {
    const pixel = (window as any).__soulMap.project(point);
    return { x: pixel.x, y: pixel.y };
  }, pop);
  await map.locator('canvas').click({ position });
  await expect(page.getByRole('region', { name: 'Ambiente do POP POP-FICTICIO' })).toBeVisible();
});
