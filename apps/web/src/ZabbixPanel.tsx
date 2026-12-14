import { Activity, ListFilter, RefreshCw, Settings2, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { InventoryPages } from './InventoryPages';
import { ZabbixMappings } from './ZabbixMappings';
import type { Asset, Inventory } from './inventory';
import {
  metricLabels, rate, sampleTime, stateLabels, zabbixRequest, type EquipmentState, type Host,
  type HostDetails, type Sample, type Status, type ZabbixConfig,
} from './monitoring';

const MonitoringAssistant = lazy(() => import('./MonitoringAssistant'));
const pageSize = 50;
const severities = ['Sem classificação', 'Informação', 'Aviso', 'Média', 'Alta', 'Desastre'];

export function StateBadge({ state }: { state: EquipmentState }) {
  return <span className="noc-state" data-state={state}><i />{stateLabels[state]}</span>;
}

function SampleValue({ sample }: { sample: Sample }) {
  if (sample.quality === 'unavailable' || sample.value === null) return <StateBadge state="unavailable" />;
  const value = typeof sample.value === 'string' ? stateLabels[sample.value] :
    sample.metric.startsWith('traffic_') ? rate(sample.value) : sample.value.toLocaleString('pt-BR');
  return <span className="sample-value">
    {sample.quality === 'stale' ? <><StateBadge state="stale" /><small>Última amostra {value}</small></> :
      typeof sample.value === 'string' ? <StateBadge state={sample.value} /> : <strong>{value}</strong>}
  </span>;
}

export function ZabbixPanel({ status, available, inventory, initialHost, onClose, onRefresh, canConfigure = true }: {
  status: Status | null;
  available: boolean;
  canConfigure?: boolean;
  inventory: Inventory | null;
  initialHost: string | null;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const [tab, setTab] = useState<'hosts' | 'mappings' | 'assistant'>('hosts');
  const [config, setConfig] = useState<ZabbixConfig | null>(null);
  const [hosts, setHosts] = useState<Host[]>([]);
  const [hostId, setHostId] = useState(initialHost ?? '');
  const [details, setDetails] = useState<HostDetails | null>(null);
  const [group, setGroup] = useState('');
  const [query, setQuery] = useState('');
  const [itemQuery, setItemQuery] = useState('');
  const [hostPage, setHostPage] = useState(0);
  const [itemPage, setItemPage] = useState(0);
  const [problemPage, setProblemPage] = useState(0);
  const [configVersion, setConfigVersion] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [nextBinding, setNextBinding] = useState<string | null>(null);
  const [assetQuery, setAssetQuery] = useState('');

  useEffect(() => {
    const request = new AbortController();
    if (!canConfigure) return;
    void zabbixRequest<ZabbixConfig>('/config', { signal: request.signal }).then(setConfig).catch((failure) => {
      if (!request.signal.aborted) setError(failure.message);
    });
    return () => request.abort();
  }, [status?.sync.last_success, configVersion, canConfigure]);

  useEffect(() => {
    const request = new AbortController();
    const search = new URLSearchParams({ q: query, group_id: group, offset: String(hostPage * pageSize) });
    const timeout = window.setTimeout(() => {
      void zabbixRequest<Host[]>(`/hosts?${search}`, { signal: request.signal }).then(setHosts).catch((failure) => {
        if (!request.signal.aborted) setError(failure.message);
      });
    }, 150);
    return () => { request.abort(); window.clearTimeout(timeout); };
  }, [query, group, hostPage, status?.sync.last_success, configVersion]);

  useEffect(() => {
    if (!hostId) return;
    const request = new AbortController();
    const search = new URLSearchParams({ q: itemQuery, offset: String(itemPage * pageSize), problem_offset: String(problemPage * pageSize) });
    const timeout = window.setTimeout(() => {
      void zabbixRequest<HostDetails>(`/hosts/${encodeURIComponent(hostId)}?${search}`,
        { signal: request.signal }).then(setDetails).catch((failure) => {
        if (!request.signal.aborted) { setDetails(null); setError(failure.message); }
      });
    }, 150);
    return () => { request.abort(); window.clearTimeout(timeout); };
  }, [hostId, itemPage, itemQuery, problemPage, status, configVersion]);

  function selectHost(id: string) {
    setHostId(id); setDetails(null); setNextBinding(null); setItemPage(0); setProblemPage(0); setItemQuery(''); setError(''); setNotice(''); setAssetQuery('');
  }

  async function refresh() {
    setBusy(true); setError(''); setNotice('');
    try {
      await zabbixRequest('/refresh', { method: 'POST' });
      setNotice('Coleta solicitada. O coletor atualiza os dados quando terminar.');
      onRefresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha ao solicitar coleta.');
    } finally { setBusy(false); }
  }

  async function bind() {
    setBusy(true); setError(''); setNotice('');
    try {
      await zabbixRequest(`/hosts/${encodeURIComponent(hostId)}/binding`, {
        method: 'PUT', body: JSON.stringify({ asset_id: nextBinding ? Number(nextBinding) : null }),
      });
      setNextBinding(null); setNotice('Vínculo atualizado.');
      setConfigVersion((version) => version + 1); onRefresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha ao atualizar o vínculo.');
    } finally { setBusy(false); }
  }

  const assetOptions = (inventory?.assets ?? []).filter(({ kind }) => ['olt', 'ont', 'router', 'switch'].includes(kind));
  const filter = assetQuery.toLowerCase().trim();
  const selection = nextBinding ?? String(details?.binding?.asset_id ?? '');
  const selectOption = (asset: Asset) => `${asset.code} · ${asset.name}`;
  const visibleAssets = assetOptions.filter((asset) => selectOption(asset).toLowerCase().includes(filter)).slice(0, 150);
  const selectedAsset = assetOptions.find((asset) => String(asset.id) === selection);
  if (selectedAsset && !visibleAssets.some(({ id }) => id === selectedAsset.id)) visibleAssets.unshift(selectedAsset);

  return <aside className="inventory-panel zabbix-panel" aria-label="Monitoramento Zabbix">
    <div className="inventory-head">
      <div className="inventory-heading-icon"><Activity size={20} /></div>
      <div><h2>Monitoramento Zabbix</h2><p>{status?.sync.mode === 'demo' ? 'Fonte simulada' : status?.sync.mode === 'live' ? 'Fonte Zabbix' : 'Aguardando a primeira coleta'}</p></div>
      <button type="button" className="plain-button" aria-label="Fechar monitoramento" onClick={onClose}><X size={20} /></button>
    </div>
    <nav className="inv-tabs" aria-label="Seções do Zabbix">
      <button type="button" aria-pressed={tab === 'hosts'} onClick={() => setTab('hosts')}><ListFilter size={15} /> Hosts e itens</button>
      {canConfigure && <button type="button" aria-pressed={tab === 'mappings'} onClick={() => setTab('mappings')}><Settings2 size={15} /> Mapeamentos</button>}
      {canConfigure && <button type="button" aria-pressed={tab === 'assistant'} onClick={() => setTab('assistant')}>Assistente</button>}
    </nav>
    <div className="inventory-body inv-stack zabbix-body">
      {!available && <p className="inv-error" role="alert">API de monitoramento indisponível.</p>}
      {status?.sync.failure && <p className="inv-error" role="alert">{status.sync.failure}</p>}
      {error && <p className="inv-error" role="alert">{error}</p>}
      {notice && <p className="inv-success" role="status">{notice}</p>}
      <div className="zabbix-sync">
        <div><strong>Última coleta</strong><small>{status?.sync.last_success ? sampleTime(status.sync.last_success) : 'Aguardando dados'}</small></div>
        {canConfigure && <button className="inv-secondary" type="button" disabled={busy} onClick={() => void refresh()}><RefreshCw size={14} /> Sincronizar</button>}
      </div>
      {tab === 'mappings' && config && <ZabbixMappings config={config}
        onChange={() => { setConfigVersion((value) => value + 1); onRefresh(); }} />}
      {tab === 'assistant' && canConfigure && <Suspense fallback={<p role="status">Carregando assistente…</p>}>
        <MonitoringAssistant sites={inventory?.sites ?? []} onApplied={() => { setConfigVersion(value => value + 1); onRefresh(); }} />
      </Suspense>}
      {tab === 'hosts' && <>
        <div className="inv-form">
          {canConfigure && <label>Grupo<select value={group} onChange={(event) => { setGroup(event.target.value); setHostPage(0); }}>
            <option value="">Todos os grupos</option>
            {config?.groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>}
          <label>Filtrar hosts<input value={query} onChange={(event) => { setQuery(event.target.value); setHostPage(0); }} placeholder="Nome do host" /></label>
          <label>Host do Zabbix<select value={hostId} onChange={(event) => selectHost(event.target.value)}>
            <option value="">Selecione um host</option>
            {hostId && !hosts.some(({ id }) => id === hostId) && <option value={hostId}>{details?.host.name ?? hostId}</option>}
            {hosts.slice(0, pageSize).map((host) => <option key={host.id} value={host.id}>{host.name}{host.asset_code ? ` · ${host.asset_code}` : ''}</option>)}
          </select></label>
          <InventoryPages page={hostPage} total={hostPage + (hosts.length > pageSize ? 2 : 1)} onPage={setHostPage} />
        </div>
        {details && <>
          <section className="inv-record" aria-label="Disponibilidade do host">
            <div className="inv-record-title"><strong>{details.host.name}</strong><StateBadge state={details.status} /></div>
            <p>ID do host · {details.host.id}</p>
            <p>{details.host.templates.join(' · ') || 'Sem templates associados'}</p>
            <small>{sampleTime(details.observed_at)}{details.vendor ? ` · ${details.vendor}` : ''}</small>
          </section>
          {canConfigure && <form className="inv-form" onSubmit={(event) => { event.preventDefault(); void bind(); }}>
            {assetOptions.length > 150 && <label>Filtrar inventário<input value={assetQuery} onChange={(event) => setAssetQuery(event.target.value)} /></label>}
            <label>Equipamento do inventário<select value={selection} onChange={(event) => setNextBinding(event.target.value)}>
              <option value="">Sem vínculo</option>
              {visibleAssets.map((asset) => <option key={asset.id} value={asset.id}>{selectOption(asset)}</option>)}
            </select></label>
            <button type="submit" className="inv-secondary" disabled={nextBinding === null || busy}>Salvar vínculo</button>
          </form>}
          <section className="inv-stack" aria-label="Métricas operacionais">
            <h3 className="inv-section-title">Tráfego, PON e ONUs</h3>
            {!details.telemetry.length && <p className="inv-muted">Sem amostras mapeadas para este host.</p>}
            {details.telemetry.map((sample) => <article key={`${sample.metric}-${sample.target}`} className="inv-record">
              <div className="inv-record-title"><strong>{metricLabels[sample.metric]}</strong><SampleValue sample={sample} /></div>
              <small>{sample.target} · {sampleTime(sample.sample_at)}</small>
            </article>)}
          </section>
          <section className="inv-stack" aria-label="Problemas ativos">
            <h3 className="inv-section-title">Problemas ativos</h3>
            {details.problems.length ? details.problems.slice(0, pageSize).map((problem) => <article className="inv-record" key={problem.id}>
              <strong className="problem-name">{problem.name}</strong>
              <small>{severities[problem.severity]} · {sampleTime(problem.opened_at)}{problem.acknowledged ? ' · Reconhecido' : ''}</small>
            </article>) : <p className="inv-muted">Nenhum problema na última coleta.</p>}
            <InventoryPages page={problemPage} total={problemPage + (details.problems.length > pageSize ? 2 : 1)} onPage={setProblemPage} />
          </section>
          <section aria-label="Itens monitorados" className="inv-stack">
            <h3 className="inv-section-title">Itens monitorados</h3>
            <div className="inv-form"><label>Filtrar itens<input value={itemQuery} onChange={(event) => { setItemQuery(event.target.value); setItemPage(0); }} /></label></div>
            {details.items.slice(0, pageSize).map((item) => <article className="inv-record" key={item.id}>
              <div className="inv-record-title"><strong>{item.name}</strong>
                <small>{item.active && item.supported && item.value !== null ? [item.value, item.units].join(' ') : 'Indisponível'}</small></div>
              <code>{item.key}</code><small>{sampleTime(item.sample_at)}{!item.active ? ' · Desabilitado' : !item.supported ? ' · Sem suporte' : ''}</small>
            </article>)}
            <InventoryPages page={itemPage} total={itemPage + (details.items.length > pageSize ? 2 : 1)} onPage={setItemPage} />
          </section>
        </>}
      </>}
    </div>
  </aside>;
}
