import { test, expect } from '@playwright/test';
import { projectOrderEvents, timelineEntries, type TimelineOrder } from '../src/incidentTimelineModel';
import type { RecordedIncident } from '../src/noc';

const base = 1_800_000_000;
const timestamp = (delta: number) => new Date((base + delta) * 1000).toISOString();
const incident: RecordedIncident = {
  id: 81, opened_at: base, resolved_at: base + 600, olt_id: 4, pon_id: 5, mode: 'live',
  olt: 'OLT-LAB', pon: '1/1', affected_onus: 3, ctos: [], confidence: 'low', candidates: [],
  impact: { at: base + 90, active: true, kind: 'pon_partial', radius_available: true,
    total: 10, offline: 3, online: 6, unknown: 1, ctos: [] },
  telegram: { opening: 'sent', recovery: 'sent' },
};
const order: TimelineOrder = {
  id: 42, incident_id: 81, status: 'resolved', created_at: timestamp(70),
  acknowledged_at: timestamp(100), started_at: timestamp(120), closed_at: timestamp(500),
};
const events = [
  { id: 7, kind: 'photo', happened_at: timestamp(150), note: 'CLIENTE-PRIVADO', actor: 'OPERADOR-PRIVADO' },
  { id: 6, kind: 'created', happened_at: timestamp(70), note: 'NOTA-PRIVADA' },
  { id: 5, kind: 'assignment', happened_at: 'invalid-date' },
];
test('projeta somente eventos persistidos e não confunde encerramento da ordem com restauração', () => {
  const entries = timelineEntries(incident, order, projectOrderEvents(events));
  expect(entries.map(row => row.key)).toEqual(['open', 'created', 'impact', 'ack', 'started', 'e:7', 'closed', 'recovery']);
  expect(entries.find(row => row.key === 'closed')?.detail).toContain('não confirma');
  expect(JSON.stringify(entries)).not.toMatch(/PRIVAD/);
  expect(timelineEntries({ ...incident, mode: 'demo' }, order, projectOrderEvents(events)).map(row => row.source)).toEqual(['incident', 'incident', 'incident']);
  expect(timelineEntries({ ...incident, resolved_at: null }).map(row => row.kind)).toEqual(['opening', 'impact']);
  expect(timelineEntries({ ...incident, impact: { ...incident.impact!, at: base - 1 }, resolved_at: base - 1 })).toHaveLength(1);
});

test('timeline na Central consulta ordem sob demanda e separa demonstração de dados privados', async ({ page }) => {
  let orderReads = 0;
  await page.route('**/api/v1/noc/incidents/history?*', route => route.fulfill({ json: {
    mode: 'live', incidents: [incident, { ...incident, id: 82, mode: 'demo', resolved_at: null }], next_before: null,
  } }));
  await page.route('**/api/v1/noc/work-orders?*', route => {
    orderReads++;
    expect(new URL(route.request().url()).searchParams.get('incident_id')).toBe('81');
    return route.fulfill({ json: { rows: [order], next_before: null } });
  });
  await page.route('**/api/v1/noc/work-orders/42*', route => {
    orderReads++;
    const before = new URL(route.request().url()).searchParams.get('before');
    return route.fulfill({ json: { order, events: before ? [{ id: 4, kind: 'note', happened_at: timestamp(80), note: 'NOTA-PRIVADA' }] : events,
      next_before: before ? null : 5 } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC', exact: true }).click();
  await page.getByRole('button', { name: 'Central de incidentes', exact: true }).click();
  const history = page.getByRole('region', { name: 'Central de incidentes' });
  const realCard = history.getByRole('article').filter({ hasText: '#81 ·' });
  const demoCard = history.getByRole('article').filter({ hasText: '#82 ·' });
  await expect(realCard).toBeVisible();
  expect(orderReads).toBe(0);
  await realCard.getByText('Linha do tempo', { exact: true }).click();
  const timeline = realCard.getByRole('region', { name: 'Linha do tempo do incidente' });
  await expect(timeline.getByText('Foto registrada', { exact: true })).toBeVisible();
  await expect(timeline.getByText('não representa estado ao vivo', { exact: false })).toBeVisible();
  await expect(timeline.getByText('Ordem encerrada', { exact: true })).toBeVisible();
  await expect(timeline.getByText('Recuperação da rede registrada', { exact: true })).toBeVisible();
  await timeline.getByRole('button', { name: 'Carregar eventos anteriores da ordem' }).click();
  await expect(timeline.getByText('Anotação registrada', { exact: true })).toBeVisible();
  if (process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({ path: process.env.SOUL_VISUAL_SCREENSHOTS + '/linha-do-tempo.png' });
  await expect(timeline).not.toContainText('PRIVAD');
  await demoCard.getByText('Linha do tempo', { exact: true }).click();
  const demo = demoCard.getByRole('region', { name: 'Linha do tempo do incidente' });
  await expect(demo.getByText('Demonstração', { exact: true })).toBeVisible();
  await expect(demo.getByText('Recuperação ainda não registrada neste histórico.')).toBeVisible();
  expect(orderReads).toBe(3);
});
