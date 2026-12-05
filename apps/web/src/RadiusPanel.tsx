import { useEffect, useState } from 'react';
import { Radio, X } from 'lucide-react';

type Session = {
  id: string; username: string; nas: string | null; started: string; stopped: string | null;
  last_seen: string; seconds: number; state: 'active' | 'stale' | 'closed';
};
type Page = { source: string; observed_at: string; sessions: Session[]; has_more: boolean };
const labels = { active: 'Ativa', stale: 'Atualização atrasada', closed: 'Encerrada' };
const date = (value: string) => new Date(value).toLocaleString('pt-BR');
const pageSize = 25;

export function RadiusPanel({ onClose }: { onClose: () => void }) {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState({ username: '', active: true, offset: 0 });
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setError('');
    async function load() {
      try {
        const response = await fetch('/api/v1/radius/sessions', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
          body: JSON.stringify({ ...query, username: query.username || null, limit: pageSize }),
        });
        if (!response.ok) throw new Error();
        const result = await response.json() as Page;
        if (!controller.signal.aborted) setPage(result);
      } catch {
        if (!controller.signal.aborted) setError('Fonte de Accounting indisponível. Tente consultar novamente.');
      }
    }
    void load();
    return () => controller.abort();
  }, [query]);

  return <aside className="inventory-panel" aria-label="RADIUS Accounting">
    <div className="inventory-head"><div className="inventory-heading-icon"><Radio size={20} /></div>
      <div><h2>RADIUS Accounting</h2><p>Sessões PPPoE</p></div>
      <button className="plain-button" aria-label="Fechar RADIUS" onClick={onClose}><X size={20} /></button>
    </div>
    <nav className="inv-tabs" aria-label="Consultas de Accounting">
      {[true, false].map(active => <button key={String(active)} aria-pressed={query.active === active}
        className={query.active === active ? 'active' : ''} onClick={() => setQuery({ active, username: input.trim(), offset: 0 })}>
        {active ? 'Sessões ativas' : 'Histórico de disponibilidade'}</button>)}
    </nav>
    <div className="inventory-body inv-stack">
      <form className="inv-form" onSubmit={e => { e.preventDefault(); setQuery({ ...query, username: input.trim(), offset: 0 }); }}>
        <label>Username do assinante<input value={input} maxLength={253} placeholder="Todos os assinantes"
          onChange={e => setInput(e.target.value)} /></label><button className="inv-secondary">Consultar</button>
      </form>
      <p className="inv-muted">O Accounting registra períodos de sessão PPPoE. Uma lacuna no histórico, por si só, não indica falha óptica.</p>
      {error && <p className="inv-error" role="alert">{error}</p>}
      {!page && !error && <p role="status">Consultando sessões…</p>}
      {page && <>
        <p className="inv-muted">{page.source === 'demo' ? 'Demonstração' : page.source.toUpperCase()} · Consulta em {date(page.observed_at)}</p>
        {!page.sessions.length && <p role="status">Nenhuma sessão encontrada para esta consulta.</p>}
        {page.sessions.map(row => <article className="inv-record" key={row.id}>
          <div className="inv-record-title"><strong>{row.username}</strong><span>{labels[row.state]}</span></div>
          <p>NAS · {row.nas || 'Indisponível'}</p><p>Conexão · {date(row.started)}</p>
          <p>Desconexão · {row.stopped ? date(row.stopped) : 'Sem registro de encerramento'}</p>
          <p>Último registro · {date(row.last_seen)}</p>
          <p>Tempo observado · {Math.floor(row.seconds / 3600)}h {Math.floor(row.seconds / 60) % 60}min {row.seconds % 60}s</p>
        </article>)}
        {(query.offset > 0 || page.has_more) && <div className="inv-tabs">
          <button disabled={!query.offset} onClick={() => setQuery({ ...query, offset: query.offset - pageSize })}>Anterior</button>
          <button disabled={!page.has_more} onClick={() => setQuery({ ...query, offset: query.offset + pageSize })}>Próxima</button>
        </div>}
      </>}
    </div>
  </aside>;
}
