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
  function feature(kind: 'customer' | 'cto', status: 'affected' | 'comparison' | 'mixed', geometry: Feature['geometry']) {
    features.push({ type: 'Feature', geometry, properties: { geo_kind: kind, geo_status: status } });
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
    if (status && cto && ctoId !== undefined) {
      if (!byCto.has(ctoId)) byCto.set(ctoId, { code: cto.code, affected: 0, comparison: 0, distances: [] });
      const group = byCto.get(ctoId)!;
      group[status]++;
      group.distances.push(routeLength([cto.geometry.coordinates, customer.geometry.coordinates]));
    }
    if (status === 'affected') {
      counts.affectedCustomers++;
      feature('customer', 'affected', customer.geometry);
    } else if (status === 'comparison') {
      counts.comparisonCustomers++;
      feature('customer', 'comparison', customer.geometry);
    }
  }
  for (const asset of data.assets) {
    if (asset.kind !== 'cto' || !isLocated(asset.geometry?.coordinates)) continue;
    if (affectedCtos.has(asset.id)) {
      counts.affectedCtos++;
      // A CTO with affected and healthy ONUs must not be declared wholly offline.
      feature('cto', comparedCtos.has(asset.id) ? 'mixed' : 'affected', asset.geometry);
    } else if (comparedCtos.has(asset.id)) {
      counts.comparisonCtos++;
      feature('cto', 'comparison', asset.geometry);
    }
  }
  const candidates = new Set(row.candidates.map(c => c.cable_id));
  for (const cable of data.cables) {
    if (candidates.has(cable.id)) counts.candidateMeters += routeLength(cable.geometry.coordinates);
  }
  return { features, ...counts, ctos: [...byCto.values()].map(group => ({
    code: group.code, affected: group.affected, comparison: group.comparison,
    maximumDistance: group.distances.reduce((max, distance) => Math.max(max, distance), 0),
  })).sort((a, b) => b.affected - a.affected || a.code.localeCompare(b.code)) };
}
