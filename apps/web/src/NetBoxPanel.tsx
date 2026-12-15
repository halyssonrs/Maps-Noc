import { NetBoxReset } from './NetBoxReset';
import { Database, RefreshCw, Search, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { NetBoxReviewDetails, netBoxReviewLabels } from './NetBoxReview';
import {
  netBoxActionLabels,
  netBoxDateTime,
  netBoxObjectLabels,
  netBoxObjectTypes,
  netboxRequest,
  type NetBoxCounts,
  type NetBoxImportedObject,
  type NetBoxPlanItem,
  type NetBoxPreview,
  type NetBoxSite,
  type NetBoxStatus,
  type NetBoxPeriodicStatus,
} from './netbox';

const PAGE_SIZE = 100;

type IncludeKey = 'racks' | 'device_types' | 'ips' | 'prefixes' | 'vlans' | 'connections';

const INCLUDE_FIELDS: { key: IncludeKey; label: string }[] = [
  { key: 'racks', label: 'Racks' },
  { key: 'device_types', label: 'Modelos' },
  { key: 'ips', label: 'IPs' },
  { key: 'prefixes', label: 'Prefixos' },
  { key: 'vlans', label: 'VLANs' },
  { key: 'connections', label: 'Conexões' },
];

const INCLUDE_DEFAULTS: Record<IncludeKey, boolean> = {
  racks: true,
  device_types: true,
  ips: true,
  prefixes: true,
  vlans: true,
  connections: true,
};

function errorMessage(failure: unknown): string {
  return failure instanceof Error ? failure.message : 'Falha inesperada na operação.';
}

interface PreviewMeta {
  id: number;
  token: string;
  counts: NetBoxCounts;
  link_count?: number;
  review?: NetBoxPreview['review'];
  parameters: NetBoxPreview['parameters'];
  created_at: string;
  applied_at: string | null;
}

export function NetBoxPanel({ onClose, canApply = true, canReset = true, periodic, onApplied }: {
  onClose: () => void; canApply?: boolean; canReset?: boolean; periodic?: NetBoxPeriodicStatus | null; onApplied?: () => Promise<void>;
}) {
  const [tab, setTab] = useState<'import' | 'imported' | 'reset'>('import');
  const [status, setStatus] = useState<NetBoxStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [sites, setSites] = useState<NetBoxSite[]>([]);
  const [siteQuery, setSiteQuery] = useState('');
  const [allSites, setAllSites] = useState(true);
  const [selectedSites, setSelectedSites] = useState<Set<number>>(new Set());
  const [includes, setIncludes] = useState<Record<IncludeKey, boolean>>(INCLUDE_DEFAULTS);
  const [preview, setPreview] = useState<NetBoxPreview | null>(null);
  const [meta, setMeta] = useState<PreviewMeta | null>(null);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [items, setItems] = useState<NetBoxPlanItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [action, setAction] = useState('');
  const [reviewState, setReviewState] = useState('');
  const [type, setType] = useState('');
  const [query, setQuery] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [loadingItems, setLoadingItems] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [imported, setImported] = useState<NetBoxImportedObject[]>([]);
  const [importedTotal, setImportedTotal] = useState(0);
  const [importType, setImportType] = useState('');

  const visibleSites = useMemo(() => {
    const needle = siteQuery.trim().toLowerCase();
    return sites.filter((site) => site.name.toLowerCase().includes(needle));
  }, [sites, siteQuery]);

  const selectedCount = allSites ? sites.length : selectedSites.size;

  async function loadStatus() {
    setStatusLoading(true);
    try {
      const data = await netboxRequest<NetBoxStatus>('/status');
      setStatus(data);
    } catch (failure) {
      setStatus({
        configured: false,
        reachable: false,
        read_only: true,
        tls_verified: true,
        host: '',
        version: null,
        error: errorMessage(failure),
      });
    } finally {
      setStatusLoading(false);
    }
  }

  function loadSites() {
    return netboxRequest<{ items: NetBoxSite[] }>('/sites')
      .then((data) => setSites(data.items))
      .catch(() => setSites([]));
  }

  useEffect(() => {
    void loadStatus();
    void loadSites();
  }, []);

  useEffect(() => {
    if (!previewId) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setLoadingItems(true);
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
      });
      if (action) params.set('action', action);
      if (reviewState) params.set('review_state', reviewState);
      if (type) params.set('object_type', type);
      if (query.trim()) params.set('q', query.trim());
      netboxRequest<NetBoxPreview>(`/previews/${previewId}?${params}`, { signal: controller.signal })
        .then((data) => {
          setPreview(data);
          setItems(data.items);
          setTotal(data.total);
        })
        .catch((failure) => {
          if (!controller.signal.aborted) setError(errorMessage(failure));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoadingItems(false);
        });
    }, 220);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [previewId, page, action, type, query, reviewState]);

  async function loadImported() {
    setLoadingItems(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: '200' });
      if (importType) params.set('object_type', importType);
      const data = await netboxRequest<{ items: NetBoxImportedObject[]; total: number }>(`/objects?${params}`);
      setImported(data.items);
      setImportedTotal(data.total);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setLoadingItems(false);
    }
  }

  useEffect(() => {
    if (tab === 'imported') void loadImported();
    // A lista é recarregada quando o filtro de tipo muda ou ao trocar de aba.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, importType]);

  function toggleSite(id: number) {
    if (allSites) {
      setAllSites(false);
      setSelectedSites(new Set([id]));
      return;
    }
    setSelectedSites((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllSites() {
    setAllSites(true);
    setSelectedSites(new Set());
  }

  function toggleInclude(key: IncludeKey) {
    setIncludes((current) => ({ ...current, [key]: !current[key] }));
  }

  async function analyze() {
    setError('');
    setNotice('');
    if (!allSites && selectedSites.size === 0) {
      setError('Selecione ao menos um POP ou mantenha a opção Todos.');
      return;
    }
    setBusy(true);
    setMeta(null);
    setPreviewId(null);
    setItems([]);
    setConfirmed(false);
    try {
      const data = await netboxRequest<{
        preview_id: number;
        token: string;
        parameters: NetBoxPreview['parameters'];
        counts: NetBoxCounts;
        link_count?: number;
        review?: NetBoxPreview['review'];
        total: number;
      }>('/preview', {
        method: 'POST',
        body: JSON.stringify({
          site_ids: allSites ? [] : [...selectedSites],
          include_racks: includes.racks,
          include_device_types: includes.device_types,
          include_ips: includes.ips,
          include_prefixes: includes.prefixes,
          include_vlans: includes.vlans,
          include_connections: includes.connections,
        }),
      });
      setPreviewId(data.preview_id);
      setMeta({
        id: data.preview_id,
        token: data.token,
        counts: data.counts,
        link_count: data.link_count,
        review: data.review,
        parameters: data.parameters,
        created_at: new Date().toISOString(),
        applied_at: null,
      });
      setPreview({
        id: data.preview_id,
        token: data.token,
        parameters: data.parameters,
        counts: data.counts,
        created_at: new Date().toISOString(),
        applied_at: null,
        total: data.total,
        items: [],
      });
      setPage(0);
      setAction('');
      setReviewState('');
      setType('');
      setQuery('');
      setConfirmed(false);
      setNotice(`Prévia ${data.preview_id} criada com ${data.total} itens.`);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!meta || !canApplyPreview) return;
    setApplying(true);
    setError('');
    setNotice('');
    try {
      const data = await netboxRequest<{ preview_id: number; counts: NetBoxCounts }>(
        `/previews/${meta.id}/apply`,
        { method: 'POST', body: JSON.stringify({ token: meta.token }) },
      );
      setMeta((current) => current ? { ...current, applied_at: new Date().toISOString() } : current);
      setPreview((current) => current ? { ...current, applied_at: new Date().toISOString(), counts: data.counts } : current);
      setConfirmed(false);
      setNotice(`Importação aplicada: ${data.counts.create} criados, ${data.counts.update} atualizados, ${data.counts.skip} sem alteração física, ${data.counts.conflict} conflitos.`);
      setTab('imported');
      await loadImported();
      await onApplied?.();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setApplying(false);
    }
  }

  const counts = meta?.counts ?? { create: 0, update: 0, skip: 0, conflict: 0 };
  const newLinks = meta?.link_count ?? 0;
  const review = meta?.review;
  const changes = counts.create + counts.update + newLinks + (review?.pending ?? 0);
  const scopeChanged = !!meta && (
    (!allSites && selectedSites.size === 0)
    || JSON.stringify(meta.parameters.site_ids ?? []) !== JSON.stringify(allSites ? [] : [...selectedSites].sort((a, b) => a - b))
    || INCLUDE_FIELDS.some(({ key }) => meta.parameters[`include_${key}`] !== includes[key])
  );
  const canApplyPreview = canApply && !scopeChanged && changes > 0 && confirmed && !busy && !applying && !meta?.applied_at && !review?.blocked;

  return (
    <aside className="inventory-panel netbox-panel" aria-label="Integração NetBox">
      <div className="inventory-head">
        <div className="inventory-heading-icon"><Database size={20} /></div>
        <div>
          <h2>Integração NetBox</h2>
          <p>Somente leitura na origem · revisão local</p>
        </div>
        <button type="button" className="plain-button" aria-label="Fechar integração NetBox" onClick={onClose}><X size={20} /></button>
      </div>

      <nav className="inv-tabs" aria-label="Seções da integração NetBox">
        <button type="button" aria-pressed={tab === 'import'} onClick={() => setTab('import')}><Upload size={15} /> Importar</button>
        <button type="button" aria-pressed={tab === 'imported'} onClick={() => setTab('imported')}><Database size={15} /> Importados</button>
        {canApply && canReset && <button type="button" aria-pressed={tab === 'reset'} onClick={()=>setTab('reset')}>Limpar importação</button>}
      </nav>

      <div className="inventory-body inv-stack">
        {error && <p className="inv-error" role="alert">{error}</p>}
        {notice && <p className="inv-success" role="status">{notice}</p>}

        <section className="netbox-card" aria-label="Sincronização periódica">
          <div className="netbox-card-head"><strong>Sincronização periódica</strong>
            <span className="netbox-count">5 min</span></div>
          {!periodic || !periodic.last_attempt ? <p className="inv-muted">Coletor ainda não iniciado ou estado indisponível.</p> :
            <>
              <p className={periodic.stale || periodic.state === 'error' ? 'inv-error' : 'inv-muted'}>
                {periodic.stale ? 'Coletor sem sinal recente' : ({
                  waiting: 'Aguardando POP confirmado', running: 'Consultando NetBox', ok: 'Em dia',
                  review: 'Alterações para revisar', error: 'Falha na última tentativa',
                } as const)[periodic.state]}{periodic.message ? ' · ' + periodic.message : ''}
              </p>
              <div className="netbox-status-grid">
                <span>POPs revisados: {periodic.scope_count}</span>
                <span>Mudanças aplicadas no último ciclo: {periodic.updated_count}</span>
                <span>Pendências: {periodic.pending_count}</span>
              </div>
              <small>Última tentativa: {netBoxDateTime(periodic.last_attempt)}</small>
              {periodic.last_success && <small> · Último ciclo concluído: {netBoxDateTime(periodic.last_success)}</small>}
              {periodic.last_update && <p className="inv-muted">Última alteração automática: {netBoxDateTime(periodic.last_update)}</p>}
              {periodic.pending_count > 0 && <details>
                <summary>Ver pendências do último ciclo</summary>
                {periodic.pending.map(item => <p key={item.type + '-' + item.id}>
                  <strong>{item.title}</strong> · {netBoxObjectLabels[item.type] ?? item.type} · {netBoxReviewLabels[item.state] ?? item.state}<br />
                  <small>{item.reason}</small>
                </p>)}
                {periodic.pending.length < periodic.pending_count && <p className="inv-muted">Lista limitada às primeiras {periodic.pending.length} pendências.</p>}
                <p className="inv-muted">Gere uma nova prévia em Importar. Divergências precisam ser conciliadas antes de aplicar.</p>
              </details>}
            </>}
          <p className="inv-muted">Atualiza nomes seguros e novos equipamentos/racks isolados com modelo conhecido, somente em POPs já confirmados. Alterações físicas existentes, conflitos e remoções exigem revisão.</p>
        </section>

        {tab === 'reset' && canApply && canReset && <NetBoxReset onApplied={async()=>{
          setMeta(null);setPreview(null);setPreviewId(null);setItems([]);setConfirmed(false);
          await onApplied?.();
        }}/>}
        {tab === 'import' && <>
          <section className="netbox-card" aria-label="Estado da fonte NetBox">
            <div className="netbox-card-head">
              <div>
                <strong>Fonte NetBox</strong>
                <small>{status?.host || 'Não configurada'}</small>
              </div>
              <span className={`netbox-dot ${status?.reachable === false ? 'is-error' : 'is-ok'}`} />
            </div>
            <div className="netbox-status-grid">
              <span>Versão {status?.version || '—'}</span>
              <span>Somente leitura</span>
              <span>TLS {status?.tls_verified ? 'validado' : '—'}</span>
            </div>
            {status && !status.reachable && <p className="inv-error">{status.error}</p>}
            {statusLoading && <p className="inv-muted">Verificando a fonte…</p>}
            <button type="button" className="inv-secondary netbox-block" onClick={() => { void loadStatus(); void loadSites(); }} disabled={statusLoading}>
              <RefreshCw size={14} /> Verificar conexão
            </button>
          </section>

          <section className="netbox-card" aria-label="Seleção de POPs">
            <div className="netbox-card-head">
              <strong>POPs</strong>
              <span className="netbox-count">{selectedCount} de {sites.length}</span>
            </div>
            <div className="netbox-toolbar">
              <label className="netbox-search">
                <Search size={14} />
                <input value={siteQuery} onChange={(event) => setSiteQuery(event.target.value)} placeholder="Filtrar POP" />
              </label>
              <button type="button" className="inv-secondary" onClick={selectAllSites}>Todos</button>
            </div>
            <div className="netbox-sites">
              {visibleSites.map((site) => {
                const checked = allSites || selectedSites.has(site.id);
                return (
                  <label key={site.id} className={`netbox-site-row ${checked ? 'is-checked' : ''}`}>
                    <input type="checkbox" checked={checked} onChange={() => toggleSite(site.id)} />
                    <span className="netbox-site-name">{site.name}{site.has_valid_location === false && <small className="netbox-site-warning">Sem localização no NetBox</small>}</span>
                    <span className="netbox-site-counts">{site.devices} eq · {site.racks} racks · {site.prefixes} pref</span>
                  </label>
                );
              })}
              {!visibleSites.length && <p className="inv-muted">Nenhum POP encontrado. A análise usará todos.</p>}
            </div>
          </section>

          <section className="netbox-card" aria-label="Conteúdos da importação">
            <div className="netbox-card-head"><strong>Conteúdos</strong></div>
            <div className="netbox-toggles">
              {INCLUDE_FIELDS.map((field) => (
                <label key={field.key} className="netbox-toggle">
                  <input type="checkbox" checked={includes[field.key]} onChange={() => toggleInclude(field.key)} />
                  <span>{field.label}</span>
                </label>
              ))}
            </div>
          </section>

          <div className="netbox-actions">
            <button type="button" className="inv-primary netbox-block" onClick={() => void analyze()} disabled={busy}>
              <Upload size={15} /> {busy ? 'Analisando…' : 'Analisar e criar prévia'}
            </button>
            <p className="inv-muted">
              O NetBox é lido apenas. Nada é aplicado sem o resumo abaixo e a confirmação do operador.
            </p>
          </div>
        </>}

        {tab === 'import' && meta && <section className="netbox-preview" aria-label="Prévia da importação">
          <div className="netbox-card-head">
            <div>
              <strong>Prévia #{meta.id}</strong>
              <small>{netBoxDateTime(meta.created_at)} · {total} itens exibidos</small>
            </div>
            {meta.applied_at ? <span className="netbox-applied">Aplicada</span> : <span className="netbox-pending">Pendente</span>}
          </div>

          <div className="netbox-tiles">
            <div className="netbox-tile netbox-tile-create"><span>Criar</span><strong>{counts.create}</strong></div>
            <div className="netbox-tile netbox-tile-update"><span>Atualizar</span><strong>{counts.update}</strong></div>
            <div className="netbox-tile netbox-tile-skip"><span>Sem alteração física</span><strong>{counts.skip}</strong></div>
            <div className="netbox-tile netbox-tile-conflict"><span>Conflito</span><strong>{counts.conflict}</strong></div>
          </div>

          {review && <section className="netbox-card" aria-label="Comparação com a última importação">
            <strong>Comparação com a última importação</strong>
            <p className="inv-muted">Abra a comparação de um item para ver as duas referências da última confirmação e os valores atuais. Ausência na fonte não autoriza apagar o inventário.</p>
            <div className="netbox-status-grid">
              {Object.entries(review.counts).filter(([, count]) => count > 0).map(([state, count]) =>
                <span key={state}>{netBoxReviewLabels[state] ?? state}: {count}</span>)}
            </div>
            {review.pending > 0 && <p className="inv-muted">{review.pending} referência(s) podem ser registradas sem substituir cadastros.</p>}
            {review.blocked && <p className="inv-error" role="alert">{review.location_blocked ? "Lote bloqueado: informe latitude e longitude dos POPs no NetBox ou selecione somente POPs com localização. Gere nova prévia. Nada será alterado." : "Lote bloqueado: confira a divergência entre os cadastros. Nada será alterado."}</p>}
          </section>}

          {newLinks > 0 && <p className="inv-muted">Vínculos com registros locais existentes: {newLinks}. Nenhum desses registros será duplicado.</p>}
          {counts.conflict > 0 && (
            <p className="inv-error">
              {counts.conflict} item(ns) em conflito não serão aplicados. Confira os dados dos dois inventários e gere uma nova prévia.
            </p>
          )}

          <div className="netbox-filters">
            <select value={action} onChange={(event) => { setAction(event.target.value); setPage(0); }} aria-label="Filtrar por ação">
              <option value="">Todas as ações</option>
              {(Object.keys(netBoxActionLabels) as (keyof typeof netBoxActionLabels)[]).map((key) => (
                <option key={key} value={key}>{netBoxActionLabels[key]}</option>
              ))}
            </select>
            <select value={type} onChange={(event) => { setType(event.target.value); setPage(0); }} aria-label="Filtrar por tipo">
              <option value="">Todos os tipos</option>
              {netBoxObjectTypes.map((key) => <option key={key} value={key}>{netBoxObjectLabels[key]}</option>)}
              <option value="rack_placement">Montagem no rack</option>
            </select>
            {review && <select value={reviewState} onChange={(event) => { setReviewState(event.target.value); setPage(0); }} aria-label="Filtrar por comparação">
              <option value="">Todas as comparações</option>
              {Object.entries(netBoxReviewLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>}
            <label className="netbox-search">
              <Search size={14} />
              <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder="Buscar no resumo" />
            </label>
          </div>

          <div className="netbox-table-wrap">
            <table className="netbox-table">
              <thead>
                <tr><th>Tipo</th><th>Título</th><th>Ação</th><th>Detalhe</th><th>Local</th></tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={`${item.object_type}-${item.netbox_id}`}>
                    <td>{item.object_type === 'rack_placement' ? 'Montagem no rack' : netBoxObjectLabels[item.object_type] ?? item.object_type}</td>
                    <td className="netbox-title">{item.title}</td>
                    <td><span className={`netbox-action netbox-action-${item.action}`}>{item.adopt_link ? (item.action === 'update' ? 'Vincular e atualizar' : 'Vincular existente') : netBoxActionLabels[item.action]}</span></td>
                    <td className="netbox-detail">{item.detail || (item.conflicts.length ? item.conflicts.join(', ') : '—')}{item.review && <NetBoxReviewDetails review={item.review} />}</td>
                    <td>{item.local_id ? `#${item.local_id}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!items.length && !loadingItems && <p className="inv-muted netbox-empty">Nenhum item corresponde aos filtros.</p>}
          </div>

          {loadingItems && <p className="inv-muted">Carregando itens…</p>}

          <div className="netbox-pagination">
            <button type="button" className="inv-secondary" disabled={page === 0} onClick={() => setPage(Math.max(0, page - 1))}>Anterior</button>
            <span>{page + 1} / {Math.max(1, Math.ceil(total / PAGE_SIZE))} · {total} itens</span>
            <button type="button" className="inv-secondary" disabled={page * PAGE_SIZE + items.length >= total} onClick={() => setPage(page + 1)}>Próxima</button>
          </div>

          <div className="netbox-apply">
            {scopeChanged && <p className="inv-muted">O recorte mudou. Gere nova prévia antes de confirmar.</p>}
            <label className="netbox-confirm">
              <input type="checkbox" checked={confirmed} disabled={scopeChanged || !!review?.blocked || !!meta.applied_at || applying} onChange={(event) => setConfirmed(event.target.checked)} />
              Li o resumo e autorizo os vínculos, referências e alterações apenas no inventário local.
            </label>
            <button type="button" className="inv-danger netbox-block" onClick={() => void apply()} disabled={!canApplyPreview}>
              {applying ? 'Aplicando…' : review?.pending && counts.create + counts.update + newLinks === 0 ? 'Registrar referências revisadas' : 'Aplicar importação'}
            </button>
            {!canApply && <p className="inv-muted">Seu perfil não permite aplicar importações.</p>}
            {meta.applied_at && <p className="inv-success">Prévia aplicada em {netBoxDateTime(meta.applied_at)}.</p>}
          </div>
        </section>}

        {tab === 'import' && !meta && <p className="inv-muted netbox-empty">
          Escolha os POPs e os conteúdos e clique em <strong>Analisar e criar prévia</strong>.
        </p>}

        {tab === 'imported' && <section className="netbox-card" aria-label="Registros importados">
          <div className="netbox-card-head">
            <strong>Registros vinculados</strong>
            <span className="netbox-count">{importedTotal}</span>
          </div>
          <div className="netbox-toolbar">
            <select value={importType} onChange={(event) => setImportType(event.target.value)} aria-label="Filtrar por tipo">
              <option value="">Todos os tipos</option>
              {netBoxObjectTypes.map((key) => <option key={key} value={key}>{netBoxObjectLabels[key]}</option>)}
            </select>
            <button type="button" className="inv-secondary" onClick={() => void loadImported()} disabled={loadingItems}>
              <RefreshCw size={14} /> Atualizar
            </button>
          </div>
          <div className="netbox-table-wrap">
            <table className="netbox-table">
              <thead>
                <tr><th>Tipo</th><th>Resumo</th><th>Vínculo local</th><th>Ação</th><th>Atualizado</th></tr>
              </thead>
              <tbody>
                {imported.map((row) => (
                  <tr key={`${row.object_type}-${row.object_id}`}>
                    <td>{netBoxObjectLabels[row.object_type] ?? row.object_type}</td>
                    <td className="netbox-title">{row.summary}</td>
                    <td>{row.local_id ? `${row.local_kind ?? 'registro'} #${row.local_id}` : '—'}</td>
                    <td><span className="netbox-action netbox-action-skip">{row.last_action}</span></td>
                    <td className="netbox-detail">{netBoxDateTime(row.last_seen_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!imported.length && !loadingItems && <p className="inv-muted netbox-empty">Nenhum registro importado ainda.</p>}
          </div>
        </section>}
      </div>
    </aside>
  );
}