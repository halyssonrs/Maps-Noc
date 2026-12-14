import { useEffect, useState } from 'react';
import { requestInventory } from './inventory';

const categories = { cto: 'CTOs', cable: 'Cabos', fiber: 'Fibras', port: 'Portas' } as const;
const states = { review: 'Revisar cadastro', free: 'Sem vínculo registrado', reserved: 'Reservadas', maintenance: 'Em manutenção' } as const;
type Category = keyof typeof categories;
type State = keyof typeof states;
type Item = { category: Category; state: State; id: number; label: string; reason: string; detail: string; parent_id: number | null };
type Report = {
  counts: Record<Category, Record<State, number>>;
  coverage: { assets: number; ports: number; cables: number; fibers: number };
  items: Item[];
  total: number;
  next_offset: number | null;
};
const pageSize = 50;

export function TopologyAuditPanel() {
  const [category, setCategory] = useState<Category | ''>('');
  const [state, setState] = useState<State>('review');
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Report | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const abort = new AbortController();
    const params = new URLSearchParams({ state, limit: String(pageSize), offset: String(offset) });
    if (category) params.set('category', category);
    setLoading(true);
    setError(false);
    setResult(null);
    requestInventory<Report>(`/topology-audit?${params}`, { signal: abort.signal })
      .then(report => { if (!abort.signal.aborted) setResult(report); })
      .catch(() => { if (!abort.signal.aborted) setError(true); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [category, state, offset, attempt]);

  const auditTotal = result && Object.values(result.counts).reduce((total, counts) => total + counts.review, 0);
  return <section className="inv-stack" aria-label="Auditoria de topologia" aria-busy={loading}>
    <h3>Auditoria de topologia</h3>
    <p className="inv-muted">Verifica a rede cadastrada, sem alterar registros. Ausência de documentação não é evidência de rompimento nem significa que o recurso esteja livre em campo.</p>
    <div className="inv-form inv-grid">
      <label>Categoria da auditoria
        <select value={category} onChange={event => { setCategory(event.target.value as Category | ''); setOffset(0); }}>
          <option value="">Todas</option>
          {Object.entries(categories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label>Estado documental
        <select value={state} onChange={event => { setState(event.target.value as State); setOffset(0); }}>
          {Object.entries(states).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <button type="button" className="inv-secondary" disabled={loading} onClick={() => { setOffset(0); setAttempt(value => value + 1); }}>Reexecutar auditoria</button>
    </div>
    {loading && <p role="status">Analisando a topologia cadastrada…</p>}
    {error && <p role="alert">Não foi possível consultar a auditoria. Confira a conexão com a API e tente novamente.</p>}
    {result && <>
      <p className="inv-muted">
        Cobertura: {result.coverage.assets} ativos · {result.coverage.ports} portas · {result.coverage.cables} cabos · {result.coverage.fibers} fibras
      </p>
      <p><strong>{auditTotal} apontamento(s) para revisão</strong> no inventário</p>
      {state === 'review' && <ul>{Object.entries(categories).map(([key, label]) => (
        <li key={key}>{label}: {result.counts[key as Category].review}</li>
      ))}</ul>}
      {!result.items.length && <p role="status">{offset === 0 ? 'Nenhum resultado para este filtro.' : 'A lista mudou. Volte para a página anterior ou reexecute a auditoria.'}</p>}
      {result.items.map(item => <article className="inv-record" key={`${item.category}-${item.id}-${item.reason}`}>
        <strong>{item.label}</strong>
        <small>{categories[item.category]} · {states[item.state]}</small>
        <p>{item.detail}</p>
      </article>)}
      {(offset > 0 || result.next_offset !== null) && <div className="inv-actions">
        <button type="button" className="inv-secondary" disabled={offset === 0} onClick={() => setOffset(value => Math.max(0, value - pageSize))}>Página anterior</button>
        <span>{result.items.length ? `${offset + 1}–${offset + result.items.length} de ${result.total}` : `${result.total} resultado(s)`}</span>
        <button type="button" className="inv-secondary" disabled={result.next_offset === null} onClick={() => setOffset(result.next_offset ?? offset)}>Próxima página</button>
      </div>}
    </>}
  </section>;
}
