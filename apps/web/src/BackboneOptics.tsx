import { useEffect, useState } from 'react';
import type { Link } from './backboneScenario';
import './backboneOptics.css';

type Observation = {
  status: string; item_key: string | null; value: number | string | null;
  sample_at: number | null; expires_at: number | null;
};
type Bound = Observation & { source: 'configured' | 'zabbix' };
type Reading = Observation & { metric: string; lane: number | null; unit: string;
  minimum: Bound | null; maximum: Bound | null; comparison: string | null };
type End = {
  port_id: number; port_label: string; site_code: string | null; asset_code: string;
  module_profile_code: string | null; host_id: string | null; status: string; readings: Reading[];
};
type Telemetry = {
  link: { id: number; code: string; capacity_bps: number }; mode: 'live' | 'demo' | null;
  config_mode: 'live' | 'demo' | null; config_status: string; cache_status: string; generated_at: number;
  endpoints: { a: End; z: End };
};

const metricLabels: Record<string, string> = {
  tx_power: 'TX', rx_power: 'RX', temperature: 'Temperatura',
  fec_corrected_total: 'FEC corrigível · acumulado', fec_uncorrectable_total: 'FEC incorrigível · acumulado',
  fec_corrected_rate: 'FEC corrigível · taxa', fec_uncorrectable_rate: 'FEC incorrigível · taxa',
};
const statusLabels: Record<string, string> = {
  fresh: 'Recente', stale: 'Desatualizado', missing: 'Item ausente no cache', ambiguous: 'Chave ambígua',
  unavailable: 'Sem amostra válida', invalid_value: 'Valor incompatível', invalid_unit: 'Unidade incompatível',
  host_unconfirmed: 'Host sem vínculo único e monitorado', mode_mismatch: 'Modo do cache difere do mapeamento',
  cache_unavailable: 'Cache indisponível', not_configured: 'Sem mapeamento', invalid_port: 'Porta incompatível',
  endpoint_changed: 'A ponta mudou no inventário; revise o mapeamento', mapped: 'Vínculo conferido',
};
const comparisonLabels: Record<string, string> = {
  within_limits: 'Dentro dos limites informados', below_minimum: 'Abaixo do mínimo',
  above_maximum: 'Acima do máximo', limits_unavailable: 'Limites indisponíveis', invalid_limits: 'Limites inconsistentes',
};
const units: Record<string, string> = {
  '': 'contagem', 'C': '°C', errors: 'erros', 'errors/s': 'erros/s',
  codewords: 'palavras-código', 'codewords/s': 'palavras-código/s',
};
const format = (value: string | number) => typeof value === 'string'
  ? value.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  : value.toLocaleString('pt-BR', { maximumFractionDigits: 8 });
const clock = (epoch: number) => new Date(epoch * 1000).toLocaleString('pt-BR');
const available = (row: Observation, now: number) =>
  row.status === 'fresh' && row.expires_at !== null && row.expires_at > now && row.value !== null;

function BoundLabel({ bound, title, now, unit }: { bound: Bound; title: string; now: number; unit: string }) {
  const show = bound.status === 'configured' || available(bound, now);
  return <span title={bound.item_key ?? undefined}>{title}: {show && bound.value !== null
    ? `${format(bound.value)} ${unit}` : 'indisponível'} ({bound.source === 'configured' ? 'configurado' : 'item Zabbix'})</span>;
}

function EndpointCard({ end, corner, now }: { end: End; corner: 'A' | 'Z'; now: number }) {
  const lanes = [...new Set(end.readings.map(row => row.lane))];
  return <article className="inv-record backbone-optics-end" aria-label={`Ponta ${corner}`}>
    <header>
      <h4>Ponta {corner} · {end.asset_code}</h4>
      <p>{end.site_code ?? 'Sem POP'} · {end.port_label}</p>
      <p className="inv-muted">{end.module_profile_code ? `Módulo cadastrado: ${end.module_profile_code} · ` : ''}
        {statusLabels[end.status] ?? 'Desconhecido'}{end.host_id ? ` · Host ${end.host_id}` : ''}</p>
    </header>
    {lanes.map(lane => <section className="backbone-optics-lane" key={lane ?? 'module'} aria-label={lane ? `Canal ${lane}` : 'Sem canal'}>
      <h5>{lane ? `Canal ${lane}` : 'Itens sem canal'}</h5>
      {end.readings.filter(row => row.lane === lane).map(row => {
        const recent = available(row, now);
        const status = row.status === 'fresh' && !recent ? 'stale' : row.status;
        const unit = units[row.unit] ?? row.unit;
        const expiredLimit = [row.minimum, row.maximum].some(bound => bound?.status === 'fresh' && !available(bound, now));
        const comparison = recent ? expiredLimit ? 'limits_unavailable' : row.comparison : null;
        return <div className="backbone-optics-value" key={row.metric}>
          <div><strong>{metricLabels[row.metric] ?? row.metric}</strong>
            <span className={comparison === 'below_minimum' || comparison === 'above_maximum' ? 'inv-error' : ''}>
              {recent && row.value !== null ? `${format(row.value)} ${unit}` : 'Desconhecido'}
            </span></div>
          <small>{statusLabels[status] ?? 'Desconhecido'}{row.sample_at ? ` · ${clock(row.sample_at)}` : ''}</small>
          {row.item_key && <small><code>{row.item_key}</code></small>}
          {row.minimum && <BoundLabel bound={row.minimum} title="Mínimo" now={now} unit={unit} />}
          {row.maximum && <BoundLabel bound={row.maximum} title="Máximo" now={now} unit={unit} />}
          {comparison && <small>{comparisonLabels[comparison]}</small>}
        </div>;
      })}
    </section>)}
    {!lanes.length && <p className="inv-muted">Sem leituras para esta ponta.</p>}
  </article>;
}

export function BackboneOptics() {
  const [links, setLinks] = useState<Link[] | null>(null);
  const [inventoryRetry, setInventoryRetry] = useState(0);
  const [link, setLink] = useState('');
  const [reload, setReload] = useState(0);
  const [record, setRecord] = useState<{ data: Telemetry; received: number; lag: number } | null>(null);
  const [tick, setTick] = useState(() => performance.now());
  const [linksError, setLinksError] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLinksError(false);
    fetch('/api/v1/inventory/backbone-topology', { credentials: 'same-origin', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error();
        const body = await response.json() as { links: Link[] };
        if (!controller.signal.aborted) setLinks(body.links);
      })
      .catch(() => { if (!controller.signal.aborted) setLinksError(true); });
    return () => controller.abort();
  }, [inventoryRetry]);

  useEffect(() => {
    if (!link) return;
    let controller: AbortController | null = null;
    let closed = false;
    async function read() {
      if (controller || document.hidden) return;
      controller = new AbortController();
      const sent = performance.now();
      try {
        const response = await fetch(`/api/v1/monitoring/backbone-optics/${encodeURIComponent(link)}`, {
          credentials: 'same-origin', signal: controller.signal,
        });
        if (!response.ok) throw Error();
        const data = await response.json() as Telemetry;
        if (closed) return;
        const received = performance.now();
        setRecord({ data, received, lag: Math.ceil((received - sent) / 1000) });
        setTick(received);
        setError(false);
      } catch {
        if (!closed) { setRecord(null); setError(true); }
      } finally {
        controller = null;
      }
    }
    void read();
    const timer = window.setInterval(() => void read(), 15_000);
    const clockTimer = window.setInterval(() => setTick(performance.now()), 1000);
    document.addEventListener('visibilitychange', read);
    return () => {
      closed = true;
      controller?.abort();
      window.clearInterval(timer);
      window.clearInterval(clockTimer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [link, reload]);

  const data = record?.data.link.id === Number(link) ? record.data : null;
  const now = record ? record.data.generated_at + record.lag + Math.max(0, (tick - record.received) / 1000) : 0;
  return <div className="inv-stack" role="region" aria-label="Monitoramento óptico do backbone">
    <p className="inv-muted">Leituras por ponta e canal, exclusivamente do cache Zabbix. Não somam dBm nem determinam se o enlace está disponível.</p>
    {linksError && <p className="inv-error" role="alert">Não foi possível carregar os enlaces. <button type="button" className="inv-secondary"
      onClick={() => setInventoryRetry(i => i + 1)}>Tentar novamente</button></p>}
    {!links && !linksError && <p role="status">Carregando enlaces…</p>}
    {links && (links.length ? <div className="inv-form backbone-optics-controls">
      <label>Enlace óptico cadastrado<select value={link} onChange={ev => {
        setRecord(null); setError(false); setLink(ev.target.value);
      }}>
        <option value="">Selecione o enlace</option>
        {links.map(row => <option key={row.id} value={row.id}>{row.code} · {row.a.asset_code} ↔ {row.z.asset_code}</option>)}
      </select></label>
      {link && <button type="button" className="inv-secondary" onClick={() => { setReload(i => i + 1); }}>Atualizar leituras do cache</button>}
    </div> : <p>Não há enlaces cadastrados para monitorar.</p>)}
    {error && <p className="inv-error" role="alert">Não foi possível ler a óptica do enlace. Nenhuma leitura anterior é exibida.</p>}
    {link && !data && !error && <p role="status">Consultando o cache local…</p>}
    {data && <div className="inv-stack">
      {(data.mode === 'demo' || data.config_mode === 'demo') && <p role="status"><strong>Demonstração · Dados fictícios</strong></p>}
      {data.config_status === 'invalid' && <p className="inv-error" role="alert">Arquivo de mapeamentos inválido ou indisponível. Revise a configuração com o administrador.</p>}
      {data.config_status === 'not_configured' && <p role="status">Mapeamentos ópticos não configurados na API.</p>}
      {data.cache_status !== 'fresh' && <p role="status">Cache Zabbix {data.cache_status === 'stale' ? 'desatualizado' : 'indisponível'}.</p>}
      <EndpointCard end={data.endpoints.a} corner="A" now={now} />
      <EndpointCard end={data.endpoints.z} corner="Z" now={now} />
    </div>}
    <p className="inv-muted">O total FEC é um contador que pode reiniciar. A taxa só aparece se houver item de taxa separado.</p>
  </div>;
}
