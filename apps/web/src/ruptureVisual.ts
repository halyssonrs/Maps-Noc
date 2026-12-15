import type { FeatureCollection } from 'geojson';
import type { Inventory } from './inventory';
import type { RecordedIncident, Snapshot } from './noc';
import { validPosition } from './geography';

type Candidate = { id: number; code: string; scope: 'fiber' | 'cable'; mapped: boolean; corroborated: boolean | null };
export type RuptureView = {
  eligible: boolean;
  current: boolean;
  collection: FeatureCollection;
  candidates: Candidate[];
  affected: number;
  possible: number;
  mappedCtos: number;
};
const empty = (): RuptureView => ({
  eligible: false, current: false, collection: { type: 'FeatureCollection', features: [] },
  candidates: [], affected: 0, possible: 0, mappedCtos: 0,
});
const validId = (id: number) => Number.isSafeInteger(id) && id > 0;
const located = (point: unknown) => validPosition(point) && (point[0] !== 0 || point[1] !== 0);
export const eligibleRupture = (incident: RecordedIncident) =>
  incident.mode === 'live' && incident.resolved_at === null && validId(incident.id)
    && validId(incident.olt_id) && validId(incident.pon_id);

/** A saved occurrence is not a fresh observation. Animate only candidates with
 * the same ID and scope in the latest validated, matching, real NOC evaluation. */
export function currentRuptureEvidence(incident: RecordedIncident, snapshot: Snapshot | null | undefined,
  connected: boolean, now = Date.now() / 1000) {
  const candidates = new Set<string>();
  const observedAt = snapshot?.generated_at;
  const lastSuccess = snapshot?.zabbix.last_success;
  if (!eligibleRupture(incident) || !snapshot || !connected || typeof observedAt !== 'number' || !Number.isFinite(observedAt) ||
      observedAt < now - 30 || observedAt > now + 5 ||
      typeof lastSuccess !== 'number' || !Number.isFinite(lastSuccess) || lastSuccess < now - 180 || lastSuccess > now + 5 ||
      snapshot.zabbix.mode !== 'live' || snapshot.zabbix.state !== 'fresh' ||
      snapshot.localization?.mode !== 'live' || snapshot.localization?.quality !== 'ok')
    return { current: false, candidates };
  const active = snapshot.incidents?.find(row => row.id === incident.id);
  const row = snapshot.localization.results.find(row => row.olt_id === incident.olt_id && row.pon_id === incident.pon_id);
  if (!active || !eligibleRupture(active) || active.olt_id !== incident.olt_id || active.pon_id !== incident.pon_id || !row
      || (!row.impact?.active && !['candidate', 'ambiguous'].includes(row.outcome)))
    return { current: false, candidates };
  if (['candidate', 'ambiguous'].includes(row.outcome) && row.confidence !== 'none') {
    const savedCandidates = new Map(incident.candidates.map(item => [`${item.cable_id}:${item.scope}`, item]));
    for (const candidate of row.candidates) {
      const key = `${candidate.cable_id}:${candidate.scope}`;
      const saved = savedCandidates.get(key);
      if (!saved) continue;
      if (candidate.scope === 'fiber') {
        const savedFibers = new Set(saved.fiber_ids);
        if (!candidate.fiber_ids.some(id => validId(id) && savedFibers.has(id))) continue;
      }
      candidates.add(key);
    }
  }
  return { current: true, candidates };
}

/** Generates only inventory infrastructure features. Subscriber collections
 * and individual PPPoE/ONU records are deliberately not consulted. */
export function ruptureMapView(inventory: Pick<Inventory, 'assets' | 'cables'> | null | undefined,
  incident: RecordedIncident, evidence = { current: false, candidates: new Set<string>() }): RuptureView {
  if (!eligibleRupture(incident)) return empty();
  const view = { ...empty(), eligible: true, current: evidence.current };
  const impact = incident.impact;
  const observed = new Map<number, 'affected' | 'possible'>();
  const declaredCodes = new Set<string>();
  if (impact?.active) {
    for (const box of impact.ctos) {
      if (!validId(box.id)) continue;
      const offline = impact.radius_available && Number.isSafeInteger(box.offline) && box.offline > 0
        && (box.status === 'affected' || box.status === 'mixed');
      if (offline || !observed.has(box.id)) observed.set(box.id, offline ? 'affected' : 'possible');
    }
  } else if (!impact && incident.affected_onus > 0) {
    for (const code of incident.ctos) if (code.trim()) declaredCodes.add(code);
  }

  const boxes = (inventory?.assets ?? []).filter(asset => asset.kind === 'cto' &&
    (observed.has(asset.id) || declaredCodes.has(asset.code)));
  const frequencies = new Map<string, number>();
  for (const box of boxes) frequencies.set(box.code, (frequencies.get(box.code) ?? 0) + 1);
  let observedAffected = 0;
  for (const status of observed.values()) if (status === 'affected') observedAffected++;
  view.affected = observedAffected + declaredCodes.size;
  view.possible = observed.size - observedAffected;
  for (const box of boxes) {
    const status = observed.get(box.id) ?? (frequencies.get(box.code) === 1 ? 'affected' : null);
    if (!status || box.geometry?.type !== 'Point' || !located(box.geometry.coordinates)) continue;
    view.collection.features.push({
      type: 'Feature', geometry: { type: 'Point', coordinates: box.geometry.coordinates.slice(0, 2) },
      properties: { rupture_kind: 'cto', rupture_status: status, rupture_current: evidence.current, cto_id: box.id },
    });
    view.mappedCtos++;
  }

  const candidateIds = new Map<number, RecordedIncident['candidates'][number]>();
  if (incident.confidence === 'low' || incident.confidence === 'medium') {
    for (const candidate of incident.candidates) {
      if (!validId(candidate.cable_id) || (candidate.scope !== 'fiber' && candidate.scope !== 'cable')) continue;
      // Prefer the more restrictive claim if the same cable appears twice.
      if (!candidateIds.has(candidate.cable_id) || candidate.scope === 'fiber') candidateIds.set(candidate.cable_id, candidate);
    }
  }
  const cables = new Map((inventory?.cables ?? []).filter(cable => candidateIds.has(cable.id)).map(cable => [cable.id, cable]));
  for (const candidate of candidateIds.values()) {
    const cable = cables.get(candidate.cable_id);
    const coords = cable?.geometry?.coordinates;
    const corroborated = evidence.current ? evidence.candidates.has(`${candidate.cable_id}:${candidate.scope}`) : null;
    const mapped = corroborated !== false && cable?.geometry?.type === 'LineString' && Array.isArray(coords) && coords.length >= 2 && coords.every(located)
      && coords.some(point => point[0] !== coords[0][0] || point[1] !== coords[0][1]);
    view.candidates.push({ id: candidate.cable_id, code: cable?.code ?? candidate.code, scope: candidate.scope, mapped, corroborated });
    if (!mapped || !coords) continue;
    view.collection.features.push({
      type: 'Feature', geometry: { type: 'LineString', coordinates: coords.map(point => point.slice(0, 2)) },
      properties: { rupture_kind: 'candidate', cable_id: candidate.cable_id, rupture_scope: candidate.scope,
        rupture_current: corroborated === true, rupture_pulse: corroborated === true },
    });
  }
  return view;
}
