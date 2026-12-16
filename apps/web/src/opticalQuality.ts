import type { FeatureCollection, Point } from 'geojson';
import type { Asset } from './inventory';

export type Quality = 'healthy' | 'warning' | 'critical' | 'unknown';
export type QualityRow = { cto_id: number; registered: number; measured: number; assessed: number;
  critical: number; warning: number; worst_rx: number | null; worst_margin: number | null;
  oldest_at: number | null; expires_at: number | null };
export type QualityReport = { fresh: boolean; expires_at: number; ctos: QualityRow[]; truncated: boolean };
export const qualityLabels: Record<Quality, string> = {
  healthy: 'Boa margem', warning: 'Atenção / parcial', critical: 'Abaixo do limite', unknown: 'Sem avaliação',
};
export const qualityColors: Record<Quality, string> = {
  healthy: '#23c77c', warning: '#f5c542', critical: '#f04455', unknown: '#8994a5',
};
export function qualityState(row?: QualityRow): Quality {
  if (!row || !row.assessed) return 'unknown';
  if (row.critical) return 'critical';
  if (row.warning || row.assessed !== row.registered) return 'warning';
  return 'healthy';
}
export type QualityProperties = { cto_id: number; code: string; quality: Quality; row: QualityRow | null };
export type QualityCollection = FeatureCollection<Point, QualityProperties>;
export function qualityFeatures(assets: Asset[], report: QualityReport | null, now: number): QualityCollection {
  const rows = new Map(report?.fresh && report.expires_at > now ? report.ctos.map(row => [row.cto_id, row] as const) : []);
  return { type: 'FeatureCollection', features: assets.flatMap(asset => {
    if (asset.kind !== 'cto' || asset.geometry?.type !== 'Point') return [];
    const [lng, lat] = asset.geometry.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng)>180 || Math.abs(lat)>90 || (!lng && !lat)) return [];
    const row = rows.get(asset.id);
    // Never retain a colored result past the oldest contributing sample.
    const current = row && row.expires_at != null && row.expires_at > now ? row : null;
    return [{ type: 'Feature', id: asset.id, geometry: asset.geometry,
      properties: { cto_id: asset.id, code: asset.code, quality: qualityState(current ?? undefined), row: current } }];
  }) };
}
