import { PlugZap, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const sources = [
  ['zabbix', 'Zabbix', 'Grupos piloto, hosts e leitura de itens.'],
  ['netbox', 'NetBox', 'Leitura de POPs, equipamentos e interfaces.'],
  ['radius', 'RADIUS', 'Uma leitura de Accounting, sem expor assinantes.'],
] as const;
type Source = typeof sources[number][0];
type Result = 'ok' | 'disabled' | 'demo' | 'configuration' | 'tls' | 'permission' | 'connection' | 'scope' | 'response';
type Probe = { source: Source; result: Result; message: string; checked_at: string };
type PendingEquipment = {
  id: number; code: string; name: string; kind: string; site_code: string | null;
  zabbix_links: number; netbox_links: number; zabbix_visible: boolean;
};
type Page = {
  items: PendingEquipment[]; next: number | null;
  zabbix: { mode: string | null; last_success: number | null };
};
const labels: Record<Result, string> = {
  ok: 'Leitura confirmada', disabled: 'Desabilitado', demo: 'Demonstração', configuration: 'Configuração',
  tls: 'Certificado / TLS', permission: 'Credencial / permissão', connection: 'Conectividade',
  scope: 'Escopo sem confirmação', response: 'Resposta inesperada',
};
const date = (d: string | number) => new Date(d).toLocaleString('pt-BR');

export default function IntegrationCenter({ onClose, onOpen, sites }: {
  onClose: () => void;
  onOpen: (source: Source) => void;
  sites: { id: number; name: string; code: string }[];
}) {
  const [tab, setTab] = useState<'tests' | 'mappings'>('tests');
  const [running, setRunning] = useState<Source | null>(null);
  const [results, setResults] = useState<Partial<Record<Source, Probe>>>({});
  const [testError, setTestError] = useState('');
  const [retry, setRetry] = useState(0);
  const [site, setSite] = useState('');
  const [cursor, setCursor] = useState(0);
  const [history, setHistory] = useState<number[]>([]);
  const [page, setPage] = useState<Page | null>(null);
  const [auditError, setAuditError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function probe(source: Source) {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setRunning(source);
    setTestError('');
    try {
      const response = await fetch(`/api/v1/integrations/${source}/test`, { method: 'POST', signal: request.signal });
      if (response.status === 429) {
        setTestError('Aguarde alguns segundos antes de repetir este teste.');
        return;
      }
      if (!response.ok) throw new Error();
      const result: Probe = await response.json();
      if (!request.signal.aborted) setResults(old => ({ ...old, [source]: result }));
    } catch {
      if (!request.signal.aborted) setTestError('A API não concluiu o teste. Confira sua sessão e a versão da API na VM.');
    } finally {
      if (controller.current === request) controller.current = null;
      if (!request.signal.aborted) setRunning(null);
    }
  }

  useEffect(() => {
    if (tab !== 'mappings') return;
    const request = new AbortController();
    setPage(null);
    setAuditError('');
    const params = new URLSearchParams({ after: String(cursor) });
    if (site) params.set('site_id', site);
    void fetch(`/api/v1/integrations/unconfirmed-equipment?${params}`, { signal: request.signal })
      .then(response => {
        if (!response.ok) throw new Error();
        return response.json() as Promise<Page>;
      })
      .then(data => { if (!request.signal.aborted) setPage(data); })
      .catch(() => { if (!request.signal.aborted) setAuditError('Não foi possível consultar os vínculos locais.'); });
    return () => request.abort();
  }, [tab, cursor, site, retry]);

  return <aside className="inventory-panel" aria-label="Central de integrações">
    <div className="inventory-head">
      <div className="inventory-heading-icon"><PlugZap size={20} /></div>
      <div><h2>Central de integrações</h2><p>Verificações de leitura e vínculos do inventário</p></div>
      <button type="button" className="plain-button" aria-label="Fechar integrações" onClick={onClose}><X size={20} /></button>
    </div>
    <nav className="inv-tabs" aria-label="Ferramentas de integração">
      <button type="button" className={tab === 'tests' ? 'active' : ''} aria-pressed={tab === 'tests'} onClick={() => setTab('tests')}>Testar fontes</button>
      <button type="button" className={tab === 'mappings' ? 'active' : ''} aria-pressed={tab === 'mappings'} onClick={() => setTab('mappings')}>Vínculos pendentes</button>
    </nav>
    <div className="inventory-body inv-stack">
      {tab === 'tests' ? <>
        <p className="inv-muted">Os testes só usam as conexões autorizadas da VM. Eles não executam sincronizações, não alteram as fontes e não exibem tokens.</p>
        {testError && <p className="inv-error" role="alert">{testError}</p>}
        {sources.map(([source, name, text]) => {
          const result = results[source];
          return <article className="inv-record" key={source}>
            <div className="inv-record-title"><strong>{name}</strong>
              <span>{running === source ? 'Testando…' : result ? labels[result.result] : 'Ainda não testado'}</span>
            </div>
            <p>{text}</p>
            {result && running !== source && <p role="status">{result.message} · {date(result.checked_at)}</p>}
            <div className="inv-tabs">
              <button type="button" disabled={running !== null} onClick={() => void probe(source)}>Testar {name}</button>
              <button type="button" onClick={() => onOpen(source)}>{source === 'netbox' ? 'Abrir prévia e importação NetBox' : `Abrir ${name}`}</button>
            </div>
          </article>;
        })}
      </> : <>
        <p className="inv-muted">OLTs, switches, roteadores e servidores sem vínculo único ou sem host visível no cache local. Uma pendência não é uma falha de rede nem obriga a cadastrar as duas fontes.</p>
        <label className="inv-form">Filtrar por POP
          <select value={site} onChange={event => {
            setSite(event.target.value); setCursor(0); setHistory([]);
          }}>
            <option value="">Todos os POPs</option>
            {sites.map(pop => <option key={pop.id} value={pop.id}>{pop.name} · {pop.code}</option>)}
          </select>
        </label>
        {auditError && <p className="inv-error" role="alert">{auditError}</p>}
        <button type="button" className="inv-secondary" onClick={() => {
          setCursor(0); setHistory([]); setRetry(value => value + 1);
        }}>Reconsultar vínculos</button>
        {!page && !auditError && <p role="status">Consultando inventário local…</p>}
        {page && <>
          <p className="inv-muted">Cache Zabbix: {page.zabbix.mode === 'demo' ? 'demonstração' : page.zabbix.mode === 'live' ? 'real' : 'sem coleta'}
            {page.zabbix.last_success ? ` · última leitura em ${date(page.zabbix.last_success * 1000)}` : ''}.</p>
          {!page.items.length && <p role="status">Nenhuma pendência nesta página.</p>}
          {page.items.map(item => <article className="inv-record" key={item.id}>
            <div className="inv-record-title"><strong>{item.code} · {item.name}</strong><span>{item.kind} · {item.site_code ?? 'Sem POP'}</span></div>
            <p>Zabbix · {item.zabbix_links === 0 ? 'Sem vínculo' : item.zabbix_links > 1 ? 'Vínculos múltiplos'
              : item.zabbix_visible ? 'Vínculo no cache' : 'Host não monitorado ou ausente do cache'}</p>
            <p>NetBox · {item.netbox_links === 0 ? 'Sem vínculo confirmado' : item.netbox_links > 1 ? 'Vínculos múltiplos' : 'Vínculo local registrado'}</p>
          </article>)}
          <div className="inv-tabs">
            <button type="button" disabled={!history.length} onClick={() => {
              setCursor(history[history.length - 1]); setHistory(history.slice(0, -1));
            }}>Anterior</button>
            <button type="button" disabled={page.next === null} onClick={() => {
              if (page.next !== null) { setHistory([...history, cursor]); setCursor(page.next); }
            }}>Próxima</button>
          </div>
        </>}
      </>}
    </div>
  </aside>;
}
