import { useEffect, useState, type FormEvent } from 'react';

type Scope = { site_id: number; site: string };
type Port = Scope & { pon_id: number; olt: string; pon: string };
type Metrics = {
  availability_percent: number | null; coverage_percent: number | null;
  unknown_seconds: number; offline_seconds: number; opened: number;
  recovered: number; unresolved: number; planned_opened: number; recurrences: number;
  mttr_seconds: number | null; registered_onus: number;
};
type Capacity = { ctos: number; ctos_without_capacity: number; cto_capacity: number | null;
  occupied_with_capacity: number; occupied: number };
type Report = { from: number; until: number; sites: (Scope & Metrics & { capacity: Capacity | null; pons: number })[];
  pons: (Port & Metrics)[]; options: { sites: Scope[]; pons: Port[] } };
type Filter = { days: string; site: string; pon: string };

const base = '/api/v1/noc/reports/management';
const initial: Filter = { days: '30', site: '', pon: '' };
const pageSize = 30;
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const instant = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });
const percent = (v: number | null) => v === null ? 'Sem evidência' : `${number.format(v)}%`;
const hours = (v: number) => `${number.format(v / 3600)} h`;
function address(f: Filter, format?: 'pdf' | 'xlsx') {
  const params = new URLSearchParams({ days: f.days });
  if (f.site) params.set('site_id', f.site);
  if (f.pon) params.set('pon_id', f.pon);
  if (format) params.set('format', format);
  return `${base}?${params}`;
}

function Measures({ row }: { row: Metrics }) {
  return <dl className="inv-grid">
    <div><dt>Disponibilidade observada</dt><dd>{percent(row.availability_percent)}</dd></div>
    <div><dt>Cobertura do período</dt><dd>{percent(row.coverage_percent)}</dd></div>
    <div><dt>Indisponibilidade observada</dt><dd>{hours(row.offline_seconds)}</dd></div>
    <div><dt>Tempo sem evidência</dt><dd>{hours(row.unknown_seconds)}</dd></div>
    <div><dt>Incidentes abertos / resolvidos</dt><dd>{row.opened} / {row.recovered}</dd></div>
    <div><dt>Ainda não resolvidos</dt><dd>{row.unresolved}</dd></div>
    <div><dt>Reincidências / dentro de manutenção</dt><dd>{row.recurrences} / {row.planned_opened}</dd></div>
    <div><dt>Tempo médio até recuperação (MTTR)</dt><dd>{row.mttr_seconds === null ? 'Sem recuperação registrada' : hours(row.mttr_seconds)}</dd></div>
    <div><dt>ONUs cadastradas</dt><dd>{row.registered_onus}</dd></div>
  </dl>;
}

export function ManagementReportsPanel() {
  const [filter, setFilter] = useState(initial);
  const [request, setRequest] = useState(initial);
  const [report, setReport] = useState<Report | null>(null);
  const [options, setOptions] = useState<Report['options']>({ sites: [], pons: [] });
  const [section, setSection] = useState<'sites' | 'pons'>('sites');
  const [page, setPage] = useState(0);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setError('');
    fetch(address(request), { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) {
          if (Array.isArray(body.detail?.sites) && !controller.signal.aborted) setOptions({ sites: body.detail.sites, pons: [] });
          throw new Error(body.detail?.message || (typeof body.detail === 'string' ? body.detail : 'Não foi possível consultar o relatório.'));
        }
        if (!controller.signal.aborted) {
          setReport(body); setOptions(body.options); setPage(0);
          if (request.pon) setSection('pons');
        }
      }).catch(e => {
        if (!controller.signal.aborted) { setReport(null); setError(e instanceof Error ? e.message : 'Relatório indisponível.'); }
      }).finally(() => { if (!controller.signal.aborted) setPending(false); });
    return () => controller.abort();
  }, [request]);

  const selectedPorts = options.pons.filter(row => !filter.site || String(row.site_id) === filter.site);
  const data = report?.[section] ?? [];
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRequest({ ...filter });
  }
  return <section className="inv-stack" aria-labelledby="management-report-title">
    <h3 id="management-report-title">Relatórios gerenciais</h3>
    <p>Histórico operacional real. Disponibilidade é calculada só no tempo observado; não representa SLA contratual.</p>
    <form className="inv-form" onSubmit={apply}>
      <div className="inv-grid">
        <label>Período<select aria-label="Período do relatório" value={filter.days} onChange={e => setFilter({ ...filter, days: e.target.value })}>
          <option value="7">7 dias</option><option value="30">30 dias</option><option value="90">90 dias</option>
        </select></label>
        <label>POP<select aria-label="POP do relatório" value={filter.site} onChange={e => setFilter({ ...filter, site: e.target.value, pon: '' })}>
          <option value="">Todos</option>{options.sites.map(s => <option key={s.site_id} value={s.site_id}>{s.site}</option>)}
        </select></label>
        <label>PON<select aria-label="PON do relatório" value={filter.pon} onChange={e => setFilter({ ...filter, pon: e.target.value })}>
          <option value="">Todas</option>{selectedPorts.map(p => <option key={p.pon_id} value={p.pon_id}>{p.site} / {p.olt} / {p.pon}</option>)}
        </select></label>
      </div>
      <button className="inv-secondary" type="submit" disabled={pending}>Consultar relatório</button>
      {!!filter.site && !selectedPorts.length && <small>Consulte o POP para carregar suas PONs.</small>}
    </form>
    {pending && <p role="status">Carregando indicadores…</p>}
    {error && <p role="alert" className="inv-error">{error}</p>}
    {!pending && report && <>
      <p>{instant.format(report.from * 1000)} a {instant.format(report.until * 1000)} UTC (dia atual parcial).</p>
      <div className="inv-tabs">
        <a className="inv-secondary" href={address(request, 'pdf')} download>Exportar PDF</a>
        <a className="inv-secondary" href={address(request, 'xlsx')} download>Exportar Excel</a>
      </div>
      <div className="inv-tabs" aria-label="Agrupamento do relatório">
        <button type="button" aria-pressed={section === 'sites'} onClick={() => { setSection('sites'); setPage(0); }}>Por POP</button>
        <button type="button" aria-pressed={section === 'pons'} onClick={() => { setSection('pons'); setPage(0); }}>Por PON</button>
      </div>
      {data.length === 0 && <p>Nenhum registro neste recorte.</p>}
      {data.slice(page * pageSize, (page + 1) * pageSize).map(row => {
        const port = 'pon_id' in row ? row : null;
        const capacity = 'capacity' in row ? row.capacity : null;
        return <article className="inv-record inv-stack" key={port?.pon_id ?? row.site_id}>
          <h4>{port ? `${row.site} / ${port.olt} / ${port.pon}` : row.site}</h4>
          <Measures row={row} />
          {capacity && <p>
            CTOs: {capacity.ctos} · {capacity.occupied} saídas ligadas ·{' '}
            {capacity.cto_capacity === null ? 'Capacidade não cadastrada'
              : `${capacity.occupied_with_capacity}/${capacity.cto_capacity} saídas ocupadas nas CTOs com capacidade registrada`}
            {capacity.ctos_without_capacity > 0 && ` · ${capacity.ctos_without_capacity} CTOs sem capacidade`}
          </p>}
        </article>;
      })}
      {data.length > pageSize && <div className="inv-tabs">
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button>
        <span>Página {page + 1} de {Math.ceil(data.length / pageSize)}</span>
        <button type="button" disabled={(page + 1) * pageSize >= data.length} onClick={() => setPage(page + 1)}>Próxima</button>
      </div>}
      <p><small>POPs somam PON-horas; falhas parciais não viram automaticamente tempo offline. Reincidência conta novas aberturas na mesma PON, sem presumir a causa. A capacidade reflete o cadastro atual.</small></p>
    </>}
  </section>;
}
