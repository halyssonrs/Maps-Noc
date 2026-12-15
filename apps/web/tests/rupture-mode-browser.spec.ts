import { expect, test } from '@playwright/test';
import type { GeoJSONSource, Map } from 'maplibre-gl';
import type { RecordedIncident, Snapshot } from '../src/noc';

const site = { id: 1, code: 'POP-LAB', name: 'POP de validação', city: 'Cidade de teste', geometry: null };
const incident: RecordedIncident = {
  id: 46, olt_id: 8, pon_id: 9, opened_at: 0, mode: 'live', resolved_at: null,
  affected_onus: 3, olt: 'OLT-LAB', pon: 'PON-LAB', ctos: ['CTO-LAB-A'],
  site_code: site.code, site_id: site.id, area: 'Região de teste', confidence: 'medium', telegram: { opening: null, recovery: null },
  candidates: [{ cable_id: 70, scope: 'fiber', code: 'CABO-LAB-X', fiber_ids: [18] }],
  impact: { active: true, kind: 'pon_partial', at: 0, radius_available: true, total: 7,
    offline: 3, online: 3, unknown: 1, ctos: [
      { id: 11, status: 'mixed', offline: 3, online: 2, unknown: 0, located: 2, max_distance_m: null },
      { id: 12, status: 'potential', offline: 0, online: 0, unknown: 1, located: 0, max_distance_m: null },
    ] },
};
const inventory = {
  sites: [site], ports: [], fibers: [], links: [], services: [], ctos: [], equipment_templates: [], cable_templates: [], backbone: [],
  assets: [
    { id: 11, kind: 'cto', code: 'CTO-LAB-A', site_id: 1, geometry: { type: 'Point', coordinates: [-38, -4] } },
    { id: 12, kind: 'cto', code: 'CTO-LAB-B', site_id: 1, geometry: { type: 'Point', coordinates: [-38.001, -4.001] } },
  ],
  cables: [{ id: 70, code: 'CABO-LAB-X', geometry: { type: 'LineString', coordinates: [[-38, -4], [-38.001, -4.001]] } }],
  customers: [{ id: 71, code: 'CLIENTE-DE-TESTE', geometry: { type: 'Point', coordinates: [-38.222, -4.252] } }],
};
const frame = (at: number, closed = false): Snapshot => ({
  type: 'snapshot', generated_at: at, sites: [site],
  olts: [{ id: 8, code: incident.olt, site_id: 1, state: 'online' }],
  ports: [{ id: 9, olt_id: 8, label: incident.pon, state: 'affected' }],
  onus: [], ctos: [], alarms: [], backbone: [],
  asset_states: {}, asset_sites: { 8: 1, 11: 1, 12: 1 }, scope_assets: { 11: [9], 12: [9] }, scope_cables: { 70: [9] },
  radius: 'ok', sessions: [],
  zabbix: { mode: 'live', last_success: at - 5, state: 'fresh' },
  incidents: [{ ...incident, opened_at: at - 40, resolved_at: closed ? at : null }],
  localization: { mode: 'live', quality: 'ok', results: [{ olt_id: 8, pon_id: 9, outcome: 'candidate', confidence: 'medium',
    candidates: incident.candidates, affected_onu_ids: [21, 22, 23], affected_cto_ids: [11],
    comparison_onu_count: 3, evidence: [], impact: { ...incident.impact!, at: at - 10 },
  }], unmapped_service_count: 0 },
});

test('abre da central, preserva privacidade, atualiza recuperação e respeita movimento reduzido', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({ status: 503, json: {} }));
  let push: ((value: Snapshot) => void) | undefined;
  await page.routeWebSocket('**/api/v1/noc/stream', socket => {
    push = value => socket.send(JSON.stringify(value));
    push(frame(Date.now() / 1000));
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC', exact: true }).click();
  await page.getByRole('button', { name: 'Abrir modo de rompimento', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Modo visual de rompimento' });
  await expect(panel.getByText('Incidente em aberto · evidência atual')).toBeVisible();
  await expect(panel.getByText('Offline observados').locator('..')).toContainText('3');
  await expect(panel.getByText('Confiança da localização: Média', { exact: false })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Enquadrar evidências' })).toBeEnabled();
  const overlays = () => page.evaluate(async () => {
    const map = (window as unknown as { __soulMap?: Map }).__soulMap;
    const data = await map?.getSource<GeoJSONSource>('noc-suspects')?.getData();
    return data?.type === 'FeatureCollection' ? data.features.flatMap(feature => feature.properties?.rupture_kind ?? []) : [];
  });
  await expect.poll(overlays).toEqual(['cto', 'cto', 'candidate']);
  expect(await page.evaluate(() => (window as unknown as { __soulMap?: Map }).__soulMap?.getPaintProperty('noc-rupture-pulse', 'line-opacity'))).toBe(0);
  await panel.getByRole('button', { name: 'Enquadrar evidências' }).click();
  await page.waitForTimeout(600);
  if (process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({ path: process.env.SOUL_VISUAL_SCREENSHOTS + '/rompimento.png' });
  push?.(frame(Date.now() / 1000, true));
  await expect(panel.getByText(/Recuperação registrada para o incidente/)).toBeVisible();
  await expect.poll(overlays).toEqual([]);
  await panel.getByRole('button', { name: 'Fechar modo de rompimento' }).click();
  await expect(panel).toHaveCount(0);
});

test('abre a triagem pelo menu móvel, sem pontos de assinantes ou incidente fictício', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: inventory }));
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({ status: 503, json: {} }));
  let push: ((value: Snapshot) => void) | undefined;
  await page.routeWebSocket('**/api/v1/noc/stream', socket => {
    push = value => socket.send(JSON.stringify(value));
    push({ ...frame(Date.now() / 1000), incidents: [{ ...incident, mode: 'demo' }] });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Mostrar menu principal', exact: true }).click();
  await page.getByRole('button', { name: 'Modo rompimento', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Modo visual de rompimento' });
  await expect(panel.getByText(/Nenhum incidente real em aberto/)).toBeVisible();
  await expect.poll(() => Boolean(push)).toBe(true);
  push!(frame(Date.now() / 1000));
  await expect(panel.getByRole('combobox', { name: 'Incidente' })).toBeVisible();
  await panel.getByRole('combobox', { name: 'Incidente' }).selectOption('46');
  await expect(panel.getByText('Incidente em aberto · evidência atual')).toBeVisible();
  expect((await panel.boundingBox())!.width).toBeLessThanOrEqual(390);
  const data = await page.evaluate(async () => {
    const map = (window as unknown as { __soulMap?: Map }).__soulMap;
    return (await map?.getSource<GeoJSONSource>('noc-nodes')?.getData());
  });
  expect(data?.type === 'FeatureCollection' && data.features.some(f => f.properties?.kind === 'customer')).toBe(false);
  if (process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({ path: process.env.SOUL_VISUAL_SCREENSHOTS + '/rompimento-mobile.png' });
  await panel.getByRole('button', { name: 'Fechar modo de rompimento' }).click();
  await expect(panel).toHaveCount(0);
});
