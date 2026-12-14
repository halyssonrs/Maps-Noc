import type { Feature } from 'geojson';
import type { Inventory } from './inventory';
import type { Coordinate } from './data';
import type { Localization } from './noc';
import { validPosition, routeLength } from './geography';

export function incidentGeography(data: Inventory | null, row: Localization) {
  const features: Feature[] = [];
  const counts = { affectedCustomers: 0, comparisonCustomers: 0, affectedCtos: 0, comparisonCtos: 0, candidateMeters: 0 };
  const byCto = new Map<number, { code: string; affected: number; comparison: number; distances: number[] }>();
  if (!data) return { features, ...counts, ctos: [] };
  if (row.impact?.active) return { features: incidentCtoFeatures(data, [row]), ...counts, ctos: [] };
  const knownCtos = new Map(data.assets.filter(asset => asset.kind === 'cto' && isLocated(asset.geometry?.coordinates))
    .map(asset => [asset.id, asset]));
  const onuCto = new Map(row.onu_cto_pairs ?? []);
  function isLocated(point: unknown): point is Coordinate {
    return validPosition(point) && !(point[0] === 0 && point[1] === 0);
  }
  const affected = new Set(row.affected_onu_ids);
  const compared = new Set(row.comparison_onu_ids ?? []);
  const affectedCtos = new Set(row.affected_cto_ids);
  const comparedCtos = new Set(row.comparison_cto_ids ?? []);
  const onusByPort = new Map(data.ports.map(port => [port.id, port.asset_id]));
  const customerOnus = new Map<number, Set<number>>();
  for (const service of data.services) {
    if (!service.active) continue;
    const onu = onusByPort.get(service.ont_port_id);
    if (onu === undefined) continue;
    if (!customerOnus.has(service.customer_id)) customerOnus.set(service.customer_id, new Set());
    customerOnus.get(service.customer_id)!.add(onu);
  }
  for (const customer of data.customers) {
    const ids = customerOnus.get(customer.id);
    // Multiple unrelated ONU associations are not reliable spatial evidence.
    if (ids?.size !== 1 || !isLocated(customer.geometry?.coordinates)) continue;
    const onu = [...ids][0];
    const ctoId = onuCto.get(onu);
    const cto = ctoId === undefined ? undefined : knownCtos.get(ctoId);
    const status = affected.has(onu) && !compared.has(onu) ? 'affected' :
      compared.has(onu) && !affected.has(onu) ? 'comparison' : null;
    if (status && cto?.geometry && ctoId !== undefined) {
      if (!byCto.has(ctoId)) byCto.set(ctoId, { code: cto.code, affected: 0, comparison: 0, distances: [] });
      const group = byCto.get(ctoId)!;
      group[status]++;
      group.distances.push(routeLength([cto.geometry.coordinates, customer.geometry.coordinates]));
    }
    if (status === 'affected') {
      counts.affectedCustomers++;
    } else if (status === 'comparison') {
      counts.comparisonCustomers++;
    }
  }
  for (const asset of data.assets) {
    if (asset.kind !== 'cto' || !isLocated(asset.geometry?.coordinates)) continue;
    if (affectedCtos.has(asset.id)) {
      counts.affectedCtos++;
    } else if (comparedCtos.has(asset.id)) {
      counts.comparisonCtos++;
    }
  }
  const candidates = new Set(row.candidates.map(c => c.cable_id));
  for (const cable of data.cables) {
    if (candidates.has(cable.id)) counts.candidateMeters += routeLength(cable.geometry.coordinates);
  }
  return { features: incidentCtoFeatures(data, [row]), ...counts, ctos: [...byCto.values()].map(group => ({
    code: group.code, affected: group.affected, comparison: group.comparison,
    maximumDistance: group.distances.reduce((max, distance) => Math.max(max, distance), 0),
  })).sort((a, b) => b.affected - a.affected || a.code.localeCompare(b.code)) };
}

/** Only collective, non-upstream hypotheses are eligible for a CTO map overlay.
 * PPPoE and subscriber coordinates are never emitted as map features.
 */
export function incidentCtoFeatures(data: Inventory | null, rows: Localization[]): Feature[] {
  if (!data) return [];
  const impacted = new Set<number>();
  const comparison = new Set<number>();
  const impactStatus = new Map<number, string>();
  for (const row of rows) {
    if (row.impact?.active) {
      for (const cto of row.impact.ctos) {
        const prior = impactStatus.get(cto.id);
        // More than one PON can contribute to one physical box.
        impactStatus.set(cto.id, prior === 'mixed' || cto.status === 'mixed' ||
          (prior !== undefined && prior !== cto.status) ? 'mixed' : cto.status);
        impacted.add(cto.id);
      }
      continue;
    }
    if (row.affected_onu_ids.length < 2 || ['upstream_or_power', 'isolated', 'no_event'].includes(row.outcome)) continue;
    for (const id of row.affected_cto_ids) impacted.add(id);
    for (const id of row.comparison_cto_ids ?? []) comparison.add(id);
  }
  return data.assets.filter(asset => asset.kind === 'cto' && impacted.has(asset.id) &&
    validPosition(asset.geometry?.coordinates) && !(asset.geometry.coordinates[0] === 0 && asset.geometry.coordinates[1] === 0))
    .map(asset => ({
      type: 'Feature', geometry: asset.geometry!,
      properties: { geo_kind: 'cto', geo_status: impactStatus.get(asset.id) ?? (comparison.has(asset.id) ? 'mixed' : 'affected'), cto_id: asset.id },
    }));
}
