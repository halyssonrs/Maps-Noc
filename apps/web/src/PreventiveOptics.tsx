import { useEffect, useState } from 'react';
import type { FeatureCollection, Point } from 'geojson';
const fmt = (value: number) => value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
import './preventive.css';

type PreventiveFeature = FeatureCollection<Point, {
  code: string; cto_id: number; mode: 'live' | 'demo'; affected_onus: number;
}>;
type Observation = { sample_at: number; value: number; metric: 'rx' | 'state' };
type Daily = { day: number; observations: number; onus: number; median: number; minimum: number; maximum: number };
type Onu = { port_id: number; code: string; latest_rx: number | null; recurrent: boolean; pon_port_id: number | null };
type Availability = { port_id: number; code: string; observations: number; drops: number; recoveries: number; latest_state: number | null };
type Report = {
  mode: 'live' | 'demo' | null; fresh: boolean; days: number; expires_at: number;
  series: Observation[]; pon_power: Daily[]; onus: Onu[]; states: Availability[];
  geojson: PreventiveFeature; truncated: boolean;
};
type Scope = { port?: number; pon?: number; map?: true };

function useReport(scope: Scope, days: string, attempt: number) {
  const [state, setState] = useState<{ key: string; report?: Report; error?: boolean }>({ key: '' });
  const { port, pon, map } = scope;
  const key = [port, pon, map, days, attempt].join(':');
  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ days });
    if (port) query.set('port', String(port));
    if (pon) query.set('pon', String(pon));
    if (map) query.set('map_only', 'true');
    fetch('/api/v1/monitoring/preventive?' + query, { signal: abort.signal, credentials: 'same-origin', cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Indisponível');
        return await response.json() as Report;
      })
      .then(report => { if (!abort.signal.aborted) setState({ key, report }); })
      .catch(() => { if (!abort.signal.aborted) setState({ key, error: true }); });
    return () => abort.abort();
  }, [days, attempt, key, port, pon, map]);
  return state.key === key ? { ...state, pending: false } : { report: undefined, error: false, pending: true };
}

function Period({ days, onChange }: { days: string; onChange: (days: string) => void }) {
  return <label>Período
    <select value={days} onChange={e => onChange(e.target.value)}>
      <option value="3">3 dias</option><option value="7">7 dias</option><option value="14">14 dias</option>
    </select>
  </label>;
}

const fmtDbm = (value: number) => `${fmt(value)} dBm`;
const stamp = (time: number) => new Date(time * 1000).toLocaleString('pt-BR');
const utcDay = (day: number) => new Date(day * 86400000).toISOString().slice(0,10).split('-').reverse().join('/');
type PointValue = { x: number; y: number };
function Graph({ samples, estimate, daily }: { samples: PointValue[]; estimate: number | null; daily: boolean }) {
  if (!samples.length) return <p>Sem amostras RX válidas neste período. O histórico começa após a atualização do coletor.</p>;
  const powers = samples.map(row => row.y).concat(estimate == null ? [] : [estimate]);
  const top = Math.ceil(Math.max(...powers) + .5), bottom = Math.floor(Math.min(...powers) - .5);
  const start = samples[0].x, end = samples.at(-1)!.x;
  const left = 53, right = 599;
  const px = (x: number) => start === end ? (left+right)/2 : left+((x-start)/(end-start))*(right-left);
  const py = (value: number) => 15+((top-value)/(top-bottom))*130;
  const dt = (x: number) => daily ? utcDay(x) : stamp(x);
  return <figure className="preventive-graph">
    <svg viewBox="0 0 630 168" role="img" aria-label={daily ? 'Medianas RX diárias na PON' : 'Histórico RX da ONU em dBm'}>
      <text x="0" y="19">{top} dBm</text><text x="0" y="149">{bottom} dBm</text>
      <path className="preventive-axis" d={`M ${left} 15 H ${right} M ${left} 145 H ${right}`} />
      {estimate !== null && <path className="preventive-estimate" d={`M ${left} ${py(estimate)} H ${right}`} />}
      {samples.slice(1).map((row, i) => {
        const previous = samples[i];
        // No connecting line over missing days or hours.
        return row.x - previous.x <= (daily ? 1 : 7200) ?
          <path key={row.x} className="preventive-measured" d={`M ${px(previous.x)} ${py(previous.y)} L ${px(row.x)} ${py(row.y)}`} /> : null;
      })}
      {samples.map(row => <circle key={row.x} className="preventive-dot" cx={px(row.x)} cy={py(row.y)} r={2.7}>
        <title>{dt(row.x)} · {fmtDbm(row.y)}</title>
      </circle>)}
    </svg>
    <figcaption>{dt(start)}{end !== start ? ` a ${dt(end)}` : ''} · {samples.length} ponto(s)
      {estimate !== null && <span className="preventive-legend-estimate">Estimativa atual: {fmtDbm(estimate)}</span>}
    </figcaption>
  </figure>;
}

type HistoryScope = Scope & { estimate?: number | null; estimatePon?: number };
export function PreventiveHistory(props: HistoryScope) {
  const [shown,setShown] = useState(false);
  return <section className="optical-power-card">
    <button className="inv-secondary" type="button" aria-expanded={shown} onClick={() => setShown(value => !value)}>
      {shown ? 'Ocultar histórico preventivo' : 'Ver histórico preventivo'}
    </button>
    {shown && <HistoryPanel {...props} />}
  </section>;
}
function HistoryPanel({ port, pon, estimate, estimatePon }: HistoryScope) {
  const [days, setDays] = useState('7');
  const [attempt, setAttempt] = useState(0);
  const { report, pending, error } = useReport({ port, pon }, days, attempt);
  const [expired,setExpired] = useState(false);
  useEffect(() => {
    setExpired(false);
    if (!report?.fresh) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0,report.expires_at*1000-Date.now()));
    return () => window.clearTimeout(timer);
  },[report]);
  const current = report?.fresh && !expired;
  const points = (pon ? report?.pon_power.map(row => ({ x: row.day, y: row.median })) :
    report?.series.filter(row => row.metric === 'rx').map(row => ({ x: row.sample_at, y: row.value }))) ?? [];
  const onu = report?.onus[0];
  const comparable = port && onu && (onu.pon_port_id == null || onu.pon_port_id === estimatePon) ? estimate ?? null : null;
  const flaky = report?.states.filter(row => row.drops >= 2 && row.recoveries >= 2) ?? [];
  return <section className="optical-power-card preventive-panel" aria-label="Histórico preventivo" aria-busy={pending}>
    <h3>Histórico preventivo · {pon ? 'PON' : 'entrada da ONU'}</h3>
    <div className="preventive-controls"><Period days={days} onChange={setDays} />
      <button className="inv-secondary" type="button" onClick={() => setAttempt(a => a + 1)}>Atualizar histórico</button>
    </div>
    {pending && <p>Consultando amostras locais…</p>}
    {error && <p role="alert">Histórico indisponível. Confira a versão da API e a migração 041.</p>}
    {report && <>
      {report.mode === 'demo' && <p><strong>DEMONSTRAÇÃO</strong> · amostras simuladas</p>}
      {!current && <p>Coleta indisponível, com erro ou vencida. Os dados abaixo são apenas históricos.</p>}
      <Graph samples={points} estimate={comparable} daily={Boolean(pon)} />
      {onu && port && comparable !== null && points.length > 0 && <>
        <p>Última amostra no histórico: <strong>{fmtDbm(points.at(-1)!.y)}</strong> · estimativa de hoje: <strong>{fmtDbm(comparable)}</strong>.</p>
        <p>Diferença: {fmt(points.at(-1)!.y - comparable)} dB. Mudanças de projeto não foram retroaplicadas ao histórico.</p>
      </>}
      {current && report.onus.some(row => row.recurrent) && <p role="status">Degradação recorrente em {new Set(report.onus.filter(row => row.recurrent).map(row => row.code)).size} ONU(s) observada(s). Validar com medição em campo.</p>}
      {pon && report.pon_power.length > 0 && <details><summary>Medianas e cobertura da PON por dia</summary>
        <ul>{report.pon_power.slice().reverse().map(row => <li key={row.day}>
          {utcDay(row.day)} UTC · {fmtDbm(row.median)} · {row.onus} ONU(s) · {row.observations} amostra(s)
        </li>)}</ul></details>}
      {pon && report.onus.length > 0 && <details><summary>ONUs com RX analisado ({report.onus.length})</summary>
        <ul>{report.onus.slice(0, 30).map(row => <li key={row.port_id}>{row.code}
          {row.recurrent && current ? ' · degradação recorrente' : ''}</li>)}</ul>
        {report.onus.length > 30 && <p>Exibidas as 30 primeiras entradas; o gráfico reúne todas as observações elegíveis.</p>}
      </details>}
      {report.states.length > 0 ? <p>
        {pon ? `${flaky.length} ONU(s) com quedas e retornos repetidos entre ${report.states.length} entrada(s) observada(s).` :
          `Quedas observadas: ${report.states[0].drops} · retornos observados: ${report.states[0].recoveries}.`}
        {port && flaky.length > 0 && ' Indício de intermitência.'}
      </p> : <p>Sem histórico de disponibilidade explicitamente mapeada para estas ONUs.</p>}
      {report.truncated && <p>Lista parcial: limite de entradas alcançado.</p>}
      <small>Amostragem local, não é o histórico completo do Zabbix. A cobertura varia por dia; lacunas não contam como quedas.
        Não confirma rompimento, não abre incidente e não envia aviso.</small>
    </>}
  </section>;
}

export function PreventiveMapPanel({ onPreview }: { onPreview: (data: FeatureCollection | null) => void }) {
  const [days, setDays] = useState('7');
  const [attempt, setAttempt] = useState(0);
  const [enabled, setEnabled] = useState(false);
  const { report, pending, error } = useReport({ map: true }, days, attempt);
  useEffect(() => {
    const until = report?.expires_at ? report.expires_at*1000 - Date.now() : 0;
    if (!enabled || !report?.fresh || until <= 0) return;
    const timer = window.setTimeout(() => { onPreview(null); setEnabled(false); }, until);
    onPreview(report.geojson);
    return () => { window.clearTimeout(timer); onPreview(null); };
  }, [enabled, report, onPreview]);
  const refresh = () => { setEnabled(false); setAttempt(a => a + 1); };
  return <div className="inv-stack preventive-panel" aria-label="Degradação recorrente nas CTOs" aria-busy={pending}>
    <div className="preventive-controls"><Period days={days} onChange={value => {setEnabled(false); setDays(value);}} />
      <button className="inv-secondary" type="button" onClick={refresh}>Atualizar análise</button></div>
    {pending && <p>Analisando amostras locais…</p>}
    {error && <p role="alert">Análise preventiva indisponível. Confira a API e a migração 041.</p>}
    {report?.mode === 'demo' && <strong>DEMONSTRAÇÃO</strong>}
    {report && !report.fresh && <p>Sem coleta recente válida. Destaques desativados.</p>}
    {report?.fresh && <>
      <p>{report.geojson.features.length} CTO(s) na rede, antes dos filtros, com indício recorrente entre as ONUs com correlação revisada e histórico suficiente.</p>
      {report.truncated && <p>Exibidas até 2.000 CTOs.</p>}
      {report.geojson.features.length > 0 && <button className="inv-secondary" type="button" aria-pressed={enabled}
        onClick={() => { if (enabled) setEnabled(false); else if (Date.now() < report.expires_at*1000) setEnabled(true); else {
          setEnabled(true); setAttempt(a => a+1);
        } }}>{enabled ? 'Ocultar destaques preventivos' : 'Mostrar destaques preventivos'}</button>}
      {enabled && <ul>{report.geojson.features.slice(0,10).map(row => <li key={row.properties.cto_id}>
        {row.properties.code} · {row.properties.affected_onus} ONU(s)</li>)}</ul>}
    </>}
    <small>Marcadores roxos indicam degradação observada e não ruptura. Não mostra endereços de assinantes.</small>
  </div>;
}
