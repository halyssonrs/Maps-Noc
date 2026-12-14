import { expect, test } from '@playwright/test';
import type { FeatureCollection } from 'geojson';
import type { Map } from 'maplibre-gl';
import { installHeatmap, syncHeatmap } from '../src/heatmapLayer';

const geojson: FeatureCollection = {
  type: 'FeatureCollection',
  features: [{
    id: 18, type: 'Feature', geometry: { type: 'Point', coordinates: [-46.6108, -23.5512] },
    properties: { cto_id: 18, code: 'CTO-TESTE-CALOR', incident_count: 3, mode: 'demo' },
  }],
};

test('reinstalls one selectively visible heat layer with incident-weighted CTO points', () => {
  const layers = new globalThis.Map<string, unknown>([['noc-pop-site', {}]]);
  const sources = new globalThis.Map<string, unknown>();
  const data: FeatureCollection[] = [];
  const visibility: string[] = [];
  const locations: (string | undefined)[] = [];
  const map = {
    addSource: (id: string) => sources.set(id, { setData: (value: FeatureCollection) => data.push(value) }),
    addLayer: (layer: { id: string }, before?: string) => { layers.set(layer.id, layer); locations.push(before); },
    getSource: (id: string) => sources.get(id),
    getLayer: (id: string) => layers.get(id),
    setLayoutProperty: (_id: string, key: string, value: string) => { expect(key).toBe('visibility'); visibility.push(value); },
  } as unknown as Map;
  installHeatmap(map);
  installHeatmap(map);
  expect(sources.size).toBe(1);
  expect(locations).toEqual(['noc-pop-site']);
  expect(JSON.stringify(layers.get('noc-incident-heat'))).toContain('incident_count');
  syncHeatmap(map, geojson);
  syncHeatmap(map, null);
  expect(data.map(x => x.features.length)).toEqual([1, 0]);
  expect(visibility).toEqual(['visible', 'none']);
  layers.clear();
  sources.clear();
  installHeatmap(map);
  syncHeatmap(map, geojson);
  expect(data[2]).toEqual(geojson);
});

test('loads exclusively on opening, changes the server period and clears a shown heatmap', async ({ page }) => {
  const periods: string[] = [];
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: {
    sites: [], assets: [{ id: 18, code: 'CTO-TESTE-CALOR', name: 'CTO teste', kind: 'cto', geometry: geojson.features[0].geometry }],
    ports: [], fibers: [], cables: [], links: [], services: [], customers: [], ctos: [], backbone: [],
    equipment_templates: [], cable_templates: [],
  } }));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.route('**/api/v1/noc/incidents/heatmap?**', async route => {
    const days = new URL(route.request().url()).searchParams.get('days')!;
    periods.push(days);
    await route.fulfill({ json: {
      available: true, mode: 'demo', days: Number(days), opened_from: 1, opened_to: 100,
      incidents_considered: 4, incidents_mapped: days === '7' ? 0 : 3,
      incidents_without_observed_cto: 1, unplaced_associations: 0,
      geojson: days === '7' ? { type: 'FeatureCollection', features: [] } : geojson,
    } });
  });
  await page.goto('/');
  expect(periods).toEqual([]);
  await page.getByRole('button', { name: 'Visualização de falhas', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Mapa de calor de incidentes' });
  await expect(panel.getByText('Somente registros de demonstração.')).toBeVisible();
  await page.getByRole('button', { name: 'Mostrar mapa de calor', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Ocultar mapa de calor', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Legenda do mapa de calor' })).toContainText('DEMONSTRAÇÃO');
  await expect.poll(() => page.evaluate(async () => {
    const map = (window as any).__soulMap;
    return (await map.getSource('noc-incident-heat').getData()).features.map((f: any) => [f.properties.cto_id, f.properties.incident_count]);
  })).toEqual([[18, 3]]);
  if (process.env.SOUL_HEATMAP_SCREENSHOT) await page.screenshot({ path: process.env.SOUL_HEATMAP_SCREENSHOT });
  await panel.getByText('CTOs e contagens distintas de incidentes').click();
  await expect(panel.getByText('CTO-TESTE-CALOR: 3 incidente(s)')).toBeVisible();
  await panel.getByRole('combobox', { name: 'Período de abertura do incidente' }).selectOption('7');
  await expect(panel.getByText('Nenhuma CTO com impacto observado e posição cadastrada neste recorte.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Ocultar mapa de calor' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Legenda do mapa de calor' })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).__soulMap.getLayoutProperty('noc-incident-heat', 'visibility'))).toBe('none');
  expect(periods).toEqual(['30', '7']);
  await panel.getByRole('button', { name: 'Recarregar histórico' }).click();
  await expect.poll(() => periods.length).toBe(3);
  expect(periods.at(-1)).toBe('7');
});
