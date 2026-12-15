import { useEffect, useState } from 'react';
import type { Filters, RecordedIncident } from './noc';
import { sampleTime } from './monitoring';
import { eligibleRupture } from './ruptureVisual';
import { IncidentTimeline } from './IncidentTimeline';

const confidence = { none: 'Não determinada', low: 'Baixa', medium: 'Média' };
const impactLabels = { affected: 'Afetada', mixed: 'Parcial', potential: 'Possivelmente afetada' };

export function IncidentCard({ incident, onOpen, onWorkOrder, onVisualizeRupture }: { incident: RecordedIncident; onOpen: (row: RecordedIncident) => void; onWorkOrder?: (row: RecordedIncident) => void; onVisualizeRupture?: (row: RecordedIncident) => void }) {
  const impact = incident.impact;
  const elapsed = incident.resolved_at === null ? null : Math.max(0, incident.resolved_at - incident.opened_at);
  return <article className="inv-record inv-stack">
    <strong>#{incident.id} · {incident.resolved_at !== null ? 'Recuperado' : 'Em aberto'} · {incident.olt} / {incident.pon}</strong>
    <small>{[incident.site_code, incident.area].filter(Boolean).join(' · ') || 'Área não registrada'} · Abertura {sampleTime(incident.opened_at)}</small>
    {elapsed !== null && <small>Recuperação {sampleTime(incident.resolved_at)} · {Math.floor(elapsed / 3600)}h {Math.floor(elapsed % 3600 / 60)}min</small>}
    <p>{impact ? (impact.radius_available ? `${impact.offline} de ${impact.total} clientes vinculados offline observados` :
      `${impact.total} clientes vinculados · quantidade offline não confirmada`) : `${incident.affected_onus} ONUs registradas no incidente`}</p>
    {impact?.radius_available && <small>{impact.online} online · {impact.unknown} sem evidência</small>}
    <small>Confiança da localização: {confidence[incident.confidence]} · {incident.candidates.length ? 'Trecho(s) candidato(s), não confirmado(s)' : 'Causa não confirmada'}</small>
    {incident.candidates.length > 0 && <p>{incident.candidates.map(row => row.code + (row.scope === 'fiber' ? ' (fibra)' : '')).join(' · ')}</p>}
    {incident.ctos.length > 0 && <small>CTOs registradas: {incident.ctos.join(' · ')}</small>}
    {((incident.historical_ctos?.length ?? 0) > 0 || (incident.historical_cables?.length ?? 0) > 0) && <details>
      <summary>Elementos associados durante a evolução</summary>
      <small>CTOs: {incident.historical_ctos?.join(' · ') || 'Nenhuma registrada'}</small>
      <small>Cabos candidatos em alguma leitura: {incident.historical_cables?.join(' · ') || 'Nenhum registrado'}</small>
    </details>}
    {impact && impact.ctos.length > 0 && <details><summary>Impacto por CTO ({impact.ctos.length})</summary><ul>
      {impact.ctos.map(box => <li key={box.id}>{incident.cto_labels?.[box.id] ?? `CTO #${box.id}`} · {impactLabels[box.status]} · {impact.radius_available ?
        `${box.offline} offline / ${box.online} online / ${box.unknown} sem evidência` : 'RADIUS indisponível'}</li>)}
    </ul></details>}
    {Boolean(incident.maintenance_windows?.length) && <small>
      Incidente durante janela(s) programada(s): {incident.maintenance_windows?.map(id => '#' + id).join(', ')}.
      {Boolean(incident.maintenance_muted?.length) && ' A abertura esteve retida pela configuração de manutenção.'}
    </small>}
    {incident.mode === 'demo' && <small>Incidente de demonstração</small>}
    {Object.values(incident.telegram).some(state => ['failed', 'uncertain', 'skipped'].includes(state ?? '')) &&
      <small className="inv-error">Aviso Telegram não confirmado ou não enviado.</small>}
    <IncidentTimeline incident={incident} />
    <button className="inv-secondary" type="button" onClick={() => onOpen(incident)}>Ver incidente no mapa</button>
    {onVisualizeRupture && eligibleRupture(incident) && <button className="inv-secondary" type="button" onClick={() => onVisualizeRupture(incident)}>Abrir modo de rompimento</button>}
    {incident.mode === 'live' && onWorkOrder && <button className="inv-secondary" type="button" onClick={() => onWorkOrder(incident)}>Ordem de serviço deste incidente</button>}
  </article>;
}

type Page = { mode: string; incidents: RecordedIncident[]; next_before: number | null };
export function IncidentHistory({ filters, onOpen, onWorkOrder, onVisualizeRupture }: { filters: Filters; onOpen: (row: RecordedIncident) => void; onWorkOrder?: (row: RecordedIncident) => void; onVisualizeRupture?: (row: RecordedIncident) => void }) {
  const [status, setStatus] = useState('all');
  const [cto, setCto] = useState('');
  const [cable, setCable] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [applied, setApplied] = useState('');
  const [cursor, setCursor] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const scope = JSON.stringify(filters);
  useEffect(() => {
    setPage(null); setCursor(null);
  }, [scope, applied]);
  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams(applied);
    const f: Filters = JSON.parse(scope);
    if (f.city) query.set('city', f.city);
    if (f.site) query.set('site_id', f.site);
    if (f.olt) query.set('olt_id', f.olt);
    if (f.pon) query.set('pon_id', f.pon);
    if (cursor !== null) query.set('before', String(cursor));
    setLoading(true); setError('');
    fetch('/api/v1/noc/incidents/history?' + query, { signal: abort.signal, credentials: 'same-origin', cache: 'no-store' })
      .then(response => {
        if (!response.ok) throw new Error('Não foi possível consultar o histórico. Confira a API e suas permissões.');
        return response.json() as Promise<Page>;
      })
      .then(result => {
        if (abort.signal.aborted) return;
        setPage(old => cursor === null || !old || old.mode !== result.mode ? result : { ...result,
          incidents: [...old.incidents, ...result.incidents.filter(row => !old.incidents.some(prior => prior.id === row.id))] });
      })
      .catch(err => { if (!abort.signal.aborted) setError(err instanceof Error ? err.message : 'Consulta indisponível.'); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [scope, applied, cursor, revision]);
  return <section className="inv-stack" aria-label="Central de incidentes">
    <h3>Central de incidentes</h3>
    <p className="inv-muted">Histórico persistente da operação. Use os filtros de cidade, POP, OLT e PON do painel e consulte por código exato da CTO ou do cabo. A localização é estimada pelo inventário atual, não uma medição do corte.</p>
    <form className="inv-form" onSubmit={event => {
      event.preventDefault();
      const params = new URLSearchParams({ status });
      if (cto.trim()) params.set('cto', cto.trim());
      if (cable.trim()) params.set('cable', cable.trim());
      if (start) params.set('opened_from', String(new Date(start + 'T00:00:00').getTime() / 1000));
      if (end) { const date = new Date(end + 'T00:00:00'); date.setDate(date.getDate() + 1); params.set('opened_to', String(date.getTime() / 1000)); }
      setPage(null); setCursor(null); setApplied(params.toString()); setRevision(n => n + 1);
    }}>
      <label>Situação<select value={status} onChange={e => setStatus(e.target.value)}><option value="all">Todas</option><option value="open">Em aberto</option><option value="resolved">Recuperados</option></select></label>
      <div className="inv-grid">
        <label>Código da CTO<input value={cto} maxLength={150} onChange={e => setCto(e.target.value)} /></label>
        <label>Código do cabo<input value={cable} maxLength={150} onChange={e => setCable(e.target.value)} /></label>
        <label>Abertura desde<input type="date" value={start} max={end || undefined} onChange={e => setStart(e.target.value)} /></label>
        <label>Abertura até<input type="date" value={end} min={start || undefined} onChange={e => setEnd(e.target.value)} /></label>
      </div>
      <button className="inv-primary">Consultar histórico</button>
    </form>
    {loading && <p role="status">Consultando incidentes…</p>}
    {error && <p role="alert" className="inv-error">{error}</p>}
    {page && !error && <>
      {page.mode === 'demo' && <p className="inv-muted">Histórico de demonstração, separado da operação real.</p>}
      {page.mode !== 'live' && page.mode !== 'demo' && <p className="inv-muted">Modo de fontes inativo ou incompatível; histórico não misturado.</p>}
      <p>{page.incidents.length} incidente(s) carregado(s)</p>
      {page.incidents.length === 0 && !loading && <p className="inv-muted">Nenhum incidente no recorte consultado.</p>}
      {page.incidents.map(row => <IncidentCard key={row.id} incident={row} onOpen={onOpen} onWorkOrder={onWorkOrder} onVisualizeRupture={onVisualizeRupture} />)}
      {page.next_before !== null && <button className="inv-secondary" disabled={loading} type="button" onClick={() => setCursor(page.next_before)}>Carregar mais incidentes</button>}
    </>}
  </section>;
}
