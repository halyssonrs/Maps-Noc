import { useEffect, useRef, useState } from 'react';
import type { FeatureCollection, Point } from 'geojson';

type Report = {
  mode: 'live' | 'demo' | 'disabled' | 'mixed';
  available: boolean;
  days: number;
  opened_from: number;
  opened_to: number;
  incidents_considered: number;
  incidents_mapped: number;
  incidents_without_observed_cto: number;
  unplaced_associations: number;
  geojson: FeatureCollection<Point, { cto_id: number; code: string; incident_count: number; mode: 'live' | 'demo' }>;
};

export function IncidentHeatmapPanel({ onPreview }: { onPreview: (geo: FeatureCollection | null) => void }) {
  const [days, setDays] = useState('30');
  const [attempt, setAttempt] = useState(0);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [visible, setVisible] = useState(false);
  const clearOverlay = useRef(onPreview);
  clearOverlay.current = onPreview;
  useEffect(() => () => clearOverlay.current(null), []);
  useEffect(() => {
    const abort = new AbortController();
    const params = new URLSearchParams({ days });
    setLoading(true);
    setError(false);
    setReport(null);
    fetch('/api/v1/noc/incidents/heatmap?' + params, { signal: abort.signal, credentials: 'same-origin', cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Consulta indisponível.');
        return await response.json() as Report;
      })
      .then(value => { if (!abort.signal.aborted) setReport(value); })
      .catch(() => { if (!abort.signal.aborted) setError(true); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [days, attempt]);

  // Never show stale overlays after changing the period or refreshing data.
  function clear() {
    onPreview(null);
    setVisible(false);
  }
  const ranked = report?.geojson.features.slice().sort((a, b) =>
    b.properties.incident_count - a.properties.incident_count || a.properties.code.localeCompare(b.properties.code, 'pt-BR'));
  return <section className="inv-stack" aria-label="Mapa de calor de incidentes" aria-busy={loading}>
    <h3>Mapa de calor de incidentes</h3>
    <p className="inv-muted">Mostra incidência histórica na posição atual das CTOs, que pode diferir da posição à época. Não localiza rompimentos nem mostra assinantes.</p>
    <div className="inv-form inv-grid">
      <label>Período de abertura do incidente
        <select value={days} onChange={event => { clear(); setDays(event.target.value); }}>
          <option value="7">Últimos 7 dias</option>
          <option value="30">Últimos 30 dias</option>
          <option value="90">Últimos 90 dias</option>
        </select>
      </label>
      <button type="button" className="inv-secondary" disabled={loading} onClick={() => { clear(); setAttempt(v => v + 1); }}>Recarregar histórico</button>
    </div>
    {loading && <p role="status">Consultando os incidentes persistidos…</p>}
    {error && <p role="alert">Não foi possível consultar o histórico. Confira a API ou recarregue a consulta.</p>}
    {report && !report.available && <p role="status">{report.mode === 'mixed'
      ? 'Histórico indisponível para fontes reais e de teste combinadas.'
      : 'Histórico indisponível enquanto o RADIUS estiver desativado.'}</p>}
    {report?.available && <>
      <p><strong>{report.mode === 'demo' ? 'Somente registros de demonstração.' : 'Somente histórico de operação real.'}</strong></p>
      <p className="inv-muted">{report.incidents_mapped} de {report.incidents_considered} incidentes com posição antes dos filtros do mapa · {report.geojson.features.length} CTO(s).</p>
      <p className="inv-muted">{report.incidents_without_observed_cto} incidente(s) sem CTO com impacto observado · {report.unplaced_associations} vínculo(s) sem CTO ativa com posição atual.</p>
      {!ranked?.length ? <p role="status">Nenhuma CTO com impacto observado e posição cadastrada neste recorte.</p> : <>
        <button type="button" className="inv-secondary" aria-pressed={visible} onClick={() => {
          if (visible) clear();
          else { onPreview(report.geojson); setVisible(true); }
        }}>{visible ? 'Ocultar mapa de calor' : 'Mostrar mapa de calor'}</button>
        <div aria-label="Legenda do mapa de calor">
          <div aria-hidden="true" style={{ height: 8, borderRadius: 6, background: 'linear-gradient(90deg, #3f8af5, #f5cf57, #ff5269)' }} />
          <small>Azul: menor concentração · amarelo/vermelho: maior concentração na área</small>
        </div>
        <details>
          <summary>CTOs e contagens distintas de incidentes</summary>
          <ul>{ranked.slice(0, 20).map(point => <li key={point.properties.cto_id}>
            {point.properties.code}: {point.properties.incident_count} incidente(s)
          </li>)}{ranked.length > 20 && <li>Mais {ranked.length - 20} CTO(s) na camada do mapa.</li>}</ul>
          <p className="inv-muted">Um incidente pode afetar mais de uma CTO. A intensidade também depende da proximidade entre CTOs.</p>
        </details>
      </>}
    </>}
  </section>;
}
