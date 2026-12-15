import { MaintenancePanel, type WindowRecord } from './MaintenancePanel';
import { inMaintenance } from './maintenanceLayer';
import type { RecordedIncident } from './noc';
import { IncidentLab } from './IncidentLab';
import { IncidentLocations } from './IncidentLocations';
import { IncidentCard, IncidentHistory } from './IncidentHistory';
import { TopologyAuditPanel } from './TopologyAuditPanel';
import { ServiceHealthPanel } from './ServiceHealthPanel';
import type { CableRecord } from './inventory';
import { Activity, Settings2, X } from 'lucide-react';
import { lazy, Suspense, useState, type FormEvent } from 'react';
import { sampleTime, rate } from './monitoring';
import { noFilters, sliceNoc, type Backbone, type Filters, type MapState, type Snapshot } from './noc';

const WorkOrdersPanel = lazy(() => import('./WorkOrdersPanel').then(module => ({default: module.WorkOrdersPanel})));
const ManagementReportsPanel = lazy(() => import('./ManagementReportsPanel').then(module => ({default: module.ManagementReportsPanel})));

const labels: Record<MapState, string> = {
  online: 'Online', offline: 'Offline', affected: 'Impacto óptico estimado',
  stale: 'Desatualizado', unavailable: 'Sem leitura', high: 'Utilização elevada',
};

const first = 40;
const confidence = { high: 'Alta', medium: 'Média', low: 'Baixa' };

function BackboneSettings({ link }: { link: Backbone }) {
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await update('PUT', { ...Object.fromEntries(form), max_age_seconds: Number(form.get('max_age_seconds')) });
  }
  async function update(method: string, body?: object) {
    setPending(true);
    setNote('');
    try {
      const response = await fetch(`/api/v1/noc/backbone/${link.id}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(typeof result.detail === 'string' ? result.detail : 'Confira os campos do mapeamento.');
      }
      setNote('Configuração atualizada. A telemetria muda na próxima leitura.');
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Falha ao salvar.');
    } finally {
      setPending(false);
    }
  }
  return <details>
    <summary><Settings2 size={14} /> Mapear itens do Zabbix</summary>
    <form className="inv-form" onSubmit={event => void save(event)}>
      <label>ID do host em uma das pontas<input required name="host_id" maxLength={100} defaultValue={link.mapping?.host_id} /></label>
      <label>Chave do item RX<input required name="rx_key" maxLength={512} defaultValue={link.mapping?.rx_key} /></label>
      <label>Chave do item TX<input required name="tx_key" maxLength={512} defaultValue={link.mapping?.tx_key} /></label>
      <div className="inv-grid">
        <label>Unidade<select name="unit" defaultValue={link.mapping?.unit ?? 'bps'}>
          {['bps', 'Bps', 'Kbps', 'Mbps', 'Gbps'].map(unit => <option key={unit}>{unit}</option>)}
        </select></label>
        <label>Validade (s)<input required name="max_age_seconds" type="number" min={30} max={86400} defaultValue={link.mapping?.max_age_seconds ?? 300} /></label>
      </div>
      <button className="inv-secondary" disabled={pending}>Salvar mapeamento</button>
      {link.mapping && <button type="button" className="inv-secondary" disabled={pending} onClick={() => void update('DELETE')}>
        Remover mapeamento
      </button>}
      {note && <p role="status">{note}</p>}
    </form>
  </details>;
}

function Stat({ label, value }: { label: string; value: number }) {
  return <div className="inv-record noc-stat"><span>{label}</span><strong>{value.toLocaleString('pt-BR')}</strong></div>;
}

export function NocPanel({ data, view, filters, live, canConfigure, canMuteMaintenance, maintenance, onFilters, onOpenSplice, cables, inventory, onLocateIncident, onOpenIncident, onVisualizeRupture, onClose }: {
  data: Snapshot | null; view: ReturnType<typeof sliceNoc> | null; filters: Filters;
  live: 'connecting' | 'live' | 'unavailable'; canConfigure: boolean; canMuteMaintenance: boolean; maintenance: WindowRecord[];
  onFilters: (filters: Filters) => void; onClose: () => void;
  onOpenSplice?: (id: number) => void;
  cables: CableRecord[]; inventory: import('./inventory').Inventory | null; onLocateIncident: (ponId: number) => void; onOpenIncident: (incident: RecordedIncident) => void;
  onVisualizeRupture?: (incident: RecordedIncident) => void;
}) {
  const [tab, setTab] = useState<'live' | 'history' | 'audit' | 'health' | 'lab' | 'maintenance' | 'orders' | 'reports'>('live');
  const [orderIncident, setOrderIncident] = useState<number | undefined>();
  function openOrder(incident: RecordedIncident) {
    if (incident.mode !== 'live') return;
    setOrderIncident(incident.id); setTab('orders');
  }
  const [diagnosticLimit, setDiagnosticLimit] = useState(first);
  const [alarmLimit, setAlarmLimit] = useState(first);
  const cities = [...new Map(data?.sites.flatMap(site => site.city ? [[site.city.trim().toLocaleLowerCase('pt-BR'), site.city.trim()] as const] : [])).values()]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const sites = data?.sites.filter(site => !filters.city ||
    site.city?.trim().toLocaleLowerCase('pt-BR') === filters.city.toLocaleLowerCase('pt-BR')) ?? [];
  const siteIds = new Set(sites.map(site => site.id));
  const olts = data?.olts.filter(olt => (!filters.site || String(olt.site_id) === filters.site) &&
    (!filters.city || (olt.site_id !== null && siteIds.has(olt.site_id)))) ?? [];
  const oltIds = new Set(olts.map(olt => olt.id));
  const ports = data?.ports.filter(port => oltIds.has(port.olt_id) && (!filters.olt || String(port.olt_id) === filters.olt)) ?? [];
  const oltNames = new Map(olts.map(olt => [olt.id, olt.code]));
  const oltProblems = view?.olts.filter(row => row.state !== 'online') ?? [];
  const ponProblems = view?.ports.filter(row => row.state === 'offline' || row.state === 'affected') ?? [];
  const collective = view?.ctos.filter(row => row.down) ?? [];
  const radiusState = data?.radius === 'ok' ? 'Accounting disponível' :
    data?.radius === 'disabled' ? 'Accounting desativado' : 'Accounting indisponível';
  return <aside className="inventory-panel" aria-label="Painel NOC">
    <div className="inventory-head">
      <div className="inventory-heading-icon"><Activity size={20} /></div>
      <div><h2>Painel NOC</h2><p>{tab === 'orders' ? 'Gestão de atendimento' : tab === 'reports' ? 'Indicadores históricos' : tab === 'lab' ? 'Simulação isolada' : live === 'live' ? 'Ao vivo' : live === 'connecting' ? 'Conectando…' : 'Reconectando…'}</p></div>
      <button type="button" className="plain-button" aria-label="Fechar painel NOC" onClick={onClose}><X size={20} /></button>
    </div>
    <div className="inventory-body inv-stack">
      <div className="inv-grid" aria-label="Áreas do NOC">
        <button className="inv-secondary" aria-pressed={tab === 'live'} onClick={() => setTab('live')}>Visão ao vivo</button>
        <button className="inv-secondary" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>Central de incidentes</button>
        <button className="inv-secondary" aria-pressed={tab === 'audit'} onClick={() => setTab('audit')}>Auditoria da rede</button>
        <button className="inv-secondary" aria-pressed={tab === 'lab'} onClick={() => setTab('lab')}>Laboratório de incidentes</button>
        <button className="inv-secondary" aria-pressed={tab === 'maintenance'} onClick={() => setTab('maintenance')}>Manutenção programada</button>
        <button className="inv-secondary" aria-pressed={tab === 'orders'} onClick={() => {setOrderIncident(undefined);setTab('orders');}}>Ordens de serviço</button>
        <button className="inv-secondary" aria-pressed={tab === 'reports'} onClick={() => setTab('reports')}>Relatórios gerenciais</button>
        <button className="inv-secondary" aria-pressed={tab === 'health'} onClick={() => setTab('health')}>Saúde do sistema</button>
      </div>
      {tab !== 'lab' && tab !== 'orders' && tab !== 'reports' && live === 'unavailable' && <p role="status" className="inv-error">
        {data ? 'Fluxo indisponível. Exibindo a última leitura recebida.' : 'Aguardando conexão com o fluxo NOC.'}
      </p>}
      {tab !== 'lab' && tab !== 'maintenance' && tab !== 'orders' && tab !== 'reports' && data && view && <>
        <form className="inv-form" aria-label="Filtros do painel NOC" onSubmit={event => event.preventDefault()}>
          <div className="inv-grid">
            <label>Cidade<select value={filters.city} onChange={event => onFilters({ ...noFilters, city: event.target.value })}>
              <option value="">Todas</option>{cities.map(city => <option key={city}>{city}</option>)}
            </select></label>
            <label>POP<select value={filters.site} onChange={event => onFilters({ ...filters, site: event.target.value, olt: '', pon: '' })}>
              <option value="">Todos</option>{sites.map(site => <option key={site.id} value={site.id}>{site.code}</option>)}
            </select></label>
            <label>OLT<select value={filters.olt} onChange={event => onFilters({ ...filters, olt: event.target.value, pon: '' })}>
              <option value="">Todas</option>{olts.map(olt => <option key={olt.id} value={olt.id}>{olt.code}</option>)}
            </select></label>
            <label>Porta PON<select value={filters.pon} onChange={event => onFilters({ ...filters, pon: event.target.value })}>
              <option value="">Todas</option>{ports.map(port => <option key={port.id} value={port.id}>{oltNames.get(port.olt_id)} · {port.label}</option>)}
            </select></label>
          </div>
          {view.scoped && <button type="button" className="inv-secondary" onClick={() => onFilters(noFilters)}>Limpar filtros</button>}
        </form>
        </> }
      {tab === 'maintenance' && <MaintenancePanel inventory={inventory} backbone={data?.backbone} canEdit={canConfigure} canMute={canMuteMaintenance} />}
      {tab === 'lab' && <IncidentLab />}
      {tab === 'history' && <IncidentHistory filters={filters} onOpen={onOpenIncident} onWorkOrder={openOrder} onVisualizeRupture={onVisualizeRupture} />}
      {tab === 'orders' && <Suspense fallback={<p role="status">Carregando ordens de serviço…</p>}><WorkOrdersPanel key={orderIncident ?? 'all'} incidentId={orderIncident} onResetIncident={() => setOrderIncident(undefined)} /></Suspense>}
      {tab === 'reports' && <Suspense fallback={<p role="status">Carregando relatórios…</p>}><ManagementReportsPanel /></Suspense>}
      {tab === 'audit' && <TopologyAuditPanel />}
      {tab === 'health' && <ServiceHealthPanel />}
      {tab === 'live' && data && view && <>
        <p className="inv-muted">Leitura {sampleTime(data.generated_at)} · {radiusState}</p>
        <section className="inv-stack" aria-label="Clientes e sessões PPPoE">
          <h3>Clientes e sessões PPPoE</h3>
          <div className="inv-grid">
            <Stat label="Clientes online" value={view.clientCounts.online} />
            <Stat label="Clientes offline" value={view.clientCounts.offline} />
            <Stat label="Clientes desatualizados" value={view.clientCounts.stale} />
            <Stat label="Clientes sem evidência" value={view.clientCounts.unavailable} />
          </div>
          <p className="inv-muted">Sessões por serviço · {view.sessionCounts.online} ativas · {view.sessionCounts.offline} encerradas · {view.sessionCounts.stale} desatualizadas · {view.sessionCounts.unavailable} sem evidência</p>
        </section>
        <IncidentLocations report={live === 'live' ? data.localization : undefined} rows={live === 'live' ? view.localizations : []}
          cables={cables} inventory={inventory} ports={view.ports} olts={view.olts} onLocate={onLocateIncident} />
        <section className="inv-stack" aria-label="Histórico de incidentes">
          <h3>Histórico de incidentes</h3>
          {!view.incidents.length && <p className="inv-muted">Nenhum incidente registrado neste recorte.</p>}
          {view.incidents.slice(0, 15).map(incident => <IncidentCard key={incident.id} incident={incident} onOpen={onOpenIncident} onWorkOrder={openOrder} onVisualizeRupture={onVisualizeRupture} />)}
          <button type="button" className="inv-secondary" onClick={() => setTab('history')}>Consultar histórico completo</button>
        </section>
        <section className="inv-stack" aria-label="Impacto na rede óptica">
          <h3>Impacto na rede óptica</h3>
          <div className="inv-grid">
            <Stat label="OLTs offline" value={oltProblems.filter(row => row.state === 'offline').length} />
            <Stat label="PONs com problemas" value={ponProblems.length} />
            <Stat label="ONUs afetadas" value={view.onus.filter(row => row.affected).length} />
            <Stat label="CTOs com impacto coletivo" value={collective.length} />
          </div>
          {oltProblems.map(olt => <p className="inv-record" key={olt.id}>{olt.code} · {labels[olt.state]}{inMaintenance(maintenance, { site: olt.site_id, olt: olt.id }) && ' · Janela ativa'}</p>)}
          {ponProblems.map(port => <p className="inv-record" key={port.id}>{oltNames.get(port.olt_id)} · PON {port.label} · {labels[port.state]}{inMaintenance(maintenance, { pon: port.id, olt: port.olt_id, site: data.olts.find(row => row.id === port.olt_id)?.site_id }) && ' · Janela ativa'}</p>)}
          {collective.map(cto => <div className="inv-record" key={cto.id}><p>{cto.code} · {cto.affected}/{cto.onus.length} ONUs afetadas</p>
            {onOpenSplice && <button type="button" className="inv-secondary" onClick={() => onOpenSplice(cto.id)}>Examinar caminho óptico</button>}</div>)}
          <p className="inv-muted">O impacto usa o caminho óptico cadastrado e as leituras do Zabbix.</p>
        </section>
        <section className="inv-stack" aria-label="Hipóteses de diagnóstico">
          <h3>Hipóteses de diagnóstico · {view.diagnoses.length}</h3>
          {data.diagnostic_rules_valid === false && <p className="inv-error" role="alert">Revise a configuração de uplinks e limites ópticos.</p>}
          {view.diagnoses.length === 0 && <p className="inv-muted">Nenhuma hipótese sustentada pelas evidências disponíveis neste recorte.</p>}
          {view.diagnoses.slice(0, diagnosticLimit).map(row => <article className="inv-record" key={row.id}>
            <div className="inv-record-title"><strong>{row.title}</strong><span>Confiança {confidence[row.confidence]}</span></div>
            <p>Última evidência · {sampleTime(row.at)}</p>
            <details>
              <summary>Ver evidências</summary>
              <ul>{row.evidence.map((item, index) => <li key={index}>
                <small>{item.source} · {sampleTime(item.at)}</small><p>{item.detail}</p>
              </li>)}</ul>
            </details>
          </article>)}
          {view.diagnoses.length > diagnosticLimit && <button type="button" className="inv-secondary"
            onClick={() => setDiagnosticLimit(diagnosticLimit + first)}>Mais hipóteses</button>}
        </section>
        <section className="inv-stack" aria-label="Alarmes ativos do Zabbix">
          <h3>Alarmes ativos do Zabbix · {view.alarms.length}</h3>
          {data.zabbix.state !== 'fresh' && <p className="inv-muted">Coleta {data.zabbix.state === 'stale' ? 'desatualizada' : 'indisponível'} · {sampleTime(data.zabbix.last_success)}</p>}
          {view.alarms.length === 0 && <p className="inv-muted">Nenhum alarme na leitura disponível para este recorte.</p>}
          {view.alarms.slice(0, alarmLimit).map(alarm => <article className="inv-record" key={alarm.id}>
            <strong>{alarm.name}</strong><p>{alarm.host_name} · Severidade {alarm.severity} · {sampleTime(alarm.opened_at)}</p>
          </article>)}
          {view.alarms.length > alarmLimit && <button type="button" className="inv-secondary" onClick={() => setAlarmLimit(alarmLimit + first)}>Mais alarmes</button>}
        </section>
        <section className="inv-stack" aria-label="Utilização do backbone">
          <h3>Utilização do backbone</h3>
          {view.backbone.length === 0 && <p className="inv-muted">Nenhum enlace associado aos POPs deste recorte.</p>}
          {view.backbone.map(link => <article className="inv-record" key={link.id}>
            <div className="inv-record-title"><strong>{link.code}</strong><span>{rate(link.capacity_bps)}</span></div>
            <p>{labels[link.state]}{inMaintenance(maintenance, { link: link.id }) && ' · Janela ativa'}</p>
            <p>{[(['RX', link.rx_bps] as const), (['TX', link.tx_bps] as const)].map(([name, value]) =>
              value === null ? `${name} sem leitura` : `${name} ${rate(value)} (${(100 * value / link.capacity_bps).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%)`).join(' · ')}</p>
            {canConfigure && <BackboneSettings key={JSON.stringify(link.mapping)} link={link} />}
          </article>)}
        </section>
      </>}
    </div>
  </aside>;
}
