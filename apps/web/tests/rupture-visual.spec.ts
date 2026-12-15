import { expect, test } from '@playwright/test';
import type { Inventory } from '../src/inventory';
import type { Localization, RecordedIncident, Snapshot } from '../src/noc';
import { currentRuptureEvidence, ruptureMapView } from '../src/ruptureVisual';

const now = 1_800_000_000;
const incident: RecordedIncident = {
  id: 42, olt_id: 8, pon_id: 9, opened_at: now - 20, mode: 'live', resolved_at: null,
  affected_onus: 3, olt: 'OLT-LAB', pon: 'PON-LAB', ctos: ['CTO-LAB-A'],
  site_code: 'POP-LAB', area: 'Região de teste', confidence: 'medium', telegram: { opening: null, recovery: null },
  candidates: [{ cable_id: 70, scope: 'fiber', code: 'CABO-LAB-X', fiber_ids: [18] }],
  impact: { active: true, kind: 'pon_partial', at: now - 10, radius_available: true, total: 7,
    offline: 3, online: 3, unknown: 1, ctos: [
      { id: 11, status: 'mixed', offline: 3, online: 2, unknown: 0, located: 2, max_distance_m: null },
      { id: 12, status: 'potential', offline: 0, online: 0, unknown: 1, located: 0, max_distance_m: null },
    ] },
};
const localization: Localization = {
  olt_id: incident.olt_id, pon_id: incident.pon_id, outcome: 'candidate', confidence: 'medium', candidates: incident.candidates,
  affected_onu_ids: [21, 22, 23], affected_cto_ids: [11], comparison_onu_count: 3, evidence: [], impact: incident.impact,
};
const snapshot = {
  generated_at: now - 3, incidents: [incident], zabbix: { mode: 'live', last_success: now - 12, state: 'fresh' },
  localization: { mode: 'live', quality: 'ok', results: [localization], unmapped_service_count: 0 },
} as Snapshot;

const inventory = {
  assets: [
    { id: 11, kind: 'cto', code: 'CTO-LAB-A', geometry: { type: 'Point', coordinates: [-38, -4] } },
    { id: 12, kind: 'cto', code: 'CTO-LAB-B', geometry: { type: 'Point', coordinates: [-38.001, -4.001] } },
    { id: 13, kind: 'cto', code: 'CTO-LAB-C', geometry: { type: 'Point', coordinates: [-38.002, -4.002] } },
    { id: 21, kind: 'ont', code: 'ONU-LAB-A', geometry: { type: 'Point', coordinates: [-38.002, -4.004] } },
  ],
  cables: [{ id: 70, code: 'CABO-LAB-X', geometry: { type: 'LineString', coordinates: [[-38, -4], [-38.001, -4.001]] } }],
  customers: [{ id: 71, name: 'Cliente fictício', geometry: { type: 'Point', coordinates: [-38.222, -4.252] } }],
} as Inventory;
const evaluate = (row = incident, frame = snapshot, connected = true) =>
  ruptureMapView(inventory, row, currentRuptureEvidence(row, frame, connected, now));

test('realça somente infraestrutura ligada ao incidente e sinaliza fibra sem acusar todo o cabo', () => {
  const result = evaluate();
  expect(result).toMatchObject({ eligible: true, current: true, affected: 1, possible: 1, mappedCtos: 2 });
  expect(result.collection.features.map(feature => feature.properties)).toEqual([
    { rupture_kind: 'cto', rupture_status: 'affected', rupture_current: true, cto_id: 11 },
    { rupture_kind: 'cto', rupture_status: 'possible', rupture_current: true, cto_id: 12 },
    { rupture_kind: 'candidate', cable_id: 70, rupture_current: true, rupture_pulse: true, rupture_scope: 'fiber' },
  ]);
  expect(JSON.stringify(result)).not.toMatch(/38\.222|Cliente fictício|ONU-LAB/);
});

test('perde o pulso quando falta confirmação atual, quando a amostra envelhece ou quando muda a hipótese', () => {
  const frames: Snapshot[] = [
    { ...snapshot, generated_at: now - 31 },
    { ...snapshot, generated_at: now + 6 },
    { ...snapshot, zabbix: { ...snapshot.zabbix, last_success: now - 181 } },
    { ...snapshot, zabbix: { ...snapshot.zabbix, state: 'stale' } },
    { ...snapshot, zabbix: { ...snapshot.zabbix, mode: 'demo' } },
    { ...snapshot, incidents: [] },
    { ...snapshot, incidents: [{ ...incident, resolved_at: now }] },
    { ...snapshot, localization: { ...snapshot.localization!, quality: 'unavailable' } },
  ];
  for (const frame of frames) {
    const result = evaluate(incident, frame);
    expect(result.current).toBe(false);
    expect(result.collection.features.at(-1)?.properties?.rupture_pulse).toBe(false);
    expect(result.collection.features.every(feature => feature.properties?.rupture_current === false)).toBe(true);
  }
  expect(evaluate(incident, snapshot, false).current).toBe(false);
  const changed = evaluate(incident, { ...snapshot, localization: { ...snapshot.localization!,
    results: [{ ...localization, candidates: [{ ...incident.candidates[0], scope: 'cable' }] }],
  } });
  expect(changed.current).toBe(true);
  expect(changed.candidates).toMatchObject([{ mapped: false, corroborated: false }]);
  expect(changed.collection.features.every(feature => feature.geometry.type === 'Point')).toBe(true);
  const changedFiber = evaluate(incident, { ...snapshot, localization: { ...snapshot.localization!,
    results: [{ ...localization, candidates: [{ ...incident.candidates[0], fiber_ids: [81] }] }],
  } });
  expect(changedFiber.candidates).toMatchObject([{ mapped: false, corroborated: false }]);
});

test('não pinta dados de demonstração ou incidentes encerrados', () => {
  for (const row of [{ ...incident, mode: 'demo' as const }, { ...incident, resolved_at: now }]) {
    expect(evaluate(row)).toMatchObject({ eligible: false, current: false, candidates: [], collection: { features: [] } });
  }
});

test('separa impacto possível do observado quando RADIUS não apura offline e não inventa coordenadas', () => {
  const uncertain = { ...incident, impact: { ...incident.impact!, radius_available: false } };
  const view = ruptureMapView({ assets: inventory.assets.map((asset, idx) => idx === 0 ?
    { ...asset, geometry: { type: 'Point', coordinates: [0, 0] } } : asset), cables: [] }, uncertain);
  expect(view).toMatchObject({ affected: 0, possible: 2, mappedCtos: 1, candidates: [{ id: 70, mapped: false }] });
  expect(view.collection.features).toHaveLength(1);
  expect(view.collection.features[0].properties?.rupture_status).toBe('possible');
  const corrupt = ruptureMapView({ assets: [], cables: [{ ...inventory.cables[0],
    geometry: { type: 'LineString', coordinates: [[-38, -4], [181, -4]] } }] }, incident);
  expect(corrupt.candidates[0].mapped).toBe(false);
  expect(corrupt.collection.features).toEqual([]);
});

test('alarme de PON sem candidato não produz linha nem ponto de corte', () => {
  const result = evaluate({ ...incident, confidence: 'none', candidates: [] });
  expect(result.candidates).toEqual([]);
  expect(result.collection.features.every(feature => feature.geometry.type === 'Point' && feature.properties?.rupture_kind === 'cto')).toBe(true);
});
