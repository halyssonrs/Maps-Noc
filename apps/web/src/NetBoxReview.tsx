import type { NetBoxReview } from './netbox';

export const netBoxReviewLabels: Record<string, string> = {
  new: 'Novo no recorte',
  legacy: 'Sem referência anterior',
  unchanged: 'Sem alteração',
  remote_changed: 'Mudou no NetBox',
  local_changed: 'Mudou no Maps NOC',
  both_changed: 'Mudou nos dois',
  missing: 'Não retornado pelo NetBox',
  outside_scope: 'Fora do recorte',
  local_missing: 'Local ausente ou arquivado',
};

const fieldLabels: Record<string, string> = {
  name: 'Nome', coordinates: 'Longitude / latitude', site: 'POP (ID NetBox)',
  height: 'Altura (U)', numbering: 'Unidade inicial', descending: 'Numeração decrescente',
  kind: 'Tipo', vendor: 'Fabricante', model: 'Modelo', serial: 'Série', address: 'IP de gestão',
  role: 'Papel', mount: 'Montagem importada', manual_mount: 'Montagem manual',
  device: 'Equipamento (ID NetBox)', label: 'Rótulo', media: 'Mídia declarada',
  enabled: 'Habilitada no cadastro', ends: 'Interfaces das pontas (IDs NetBox)', status: 'Estado declarado',
  rack: 'Rack', unit: 'U inicial', face: 'Face', full_depth: 'Profundidade total',
};

function format(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (Array.isArray(value)) return value.map(format).join(' / ');
  if (typeof value === 'object') return Object.entries(value).map(([key, v]) => `${fieldLabels[key] ?? key}: ${format(v)}`).join(' · ');
  return String(value);
}

export function NetBoxReviewDetails({ review }: { review: NetBoxReview }) {
  const sources = [review.previous_remote, review.previous_local, review.remote, review.local];
  const names = ['Última referência NetBox', 'Última referência Maps NOC', 'NetBox agora', 'Maps NOC agora'];
  const fields = [...new Set(sources.flatMap(source => Object.keys(source ?? {})))];
  return <details style={{marginTop: 4}}>
    <summary>{netBoxReviewLabels[review.state] ?? review.state}
      {review.different_fields.length ? ` · ${review.different_fields.length} campo(s) diferente(s)` : ''}
    </summary>
    <div className="inv-stack" style={{minWidth: 160, maxWidth: 260, overflowWrap: 'anywhere'}}>
      {sources.map((source, i) => <section key={names[i]}>
        <strong>{names[i]}</strong>
        {source ? <dl>{fields.filter(field => field in source).map(field => <div key={field}>
          <dt>{fieldLabels[field] ?? field}</dt><dd>{format(source[field])}</dd>
        </div>)}</dl> : <p className="inv-muted">Sem registro comparável.</p>}
      </section>)}
      {review.state === 'missing' && <p className="inv-muted">Pode ter sido removido ou estar invisível para o token. O cadastro local será preservado.</p>}
      {review.state === 'outside_scope' && <p className="inv-muted">O objeto continua visível no NetBox, mas está fora dos POPs analisados.</p>}
      {review.pending && <p className="inv-muted">A confirmação registrará a referência sem renomear ou duplicar este objeto.</p>}
    </div>
  </details>;
}
