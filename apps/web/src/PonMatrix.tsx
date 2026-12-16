import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Activity, Crosshair, RadioTower, X } from 'lucide-react';
import type { Inventory, Port } from './inventory';
import { sampleTime, zabbixRequest, type HostDetails, type Status } from './monitoring';
import type { MapState, Snapshot } from './noc';
import { indexPonMatrix, mappedPonPower, monitoredHost, onuCounters, ponCard, ponMatrixSnapshot, type PonScope } from './ponMatrixModel';
import './ponMatrix.css';

const portState: Record<MapState, string> = {
  online: 'Online', offline: 'Offline', affected: 'Afetada pela OLT', high: 'Carga alta',
  stale: 'Leitura vencida', unavailable: 'Sem leitura válida',
};
const integer = new Intl.NumberFormat('pt-BR');
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2, minimumFractionDigits: 1 });
const pageSize = 64;
const empty = '—';
const fmt = (value: number | null) => value == null ? empty : integer.format(value);

type Props = {
  inventory: Inventory | null;
  snapshot: Snapshot | null;
  stream: string;
  monitoring?: Status | null;
  onClose: () => void;
  onOpenPon: (scope: PonScope) => void;
};

type HostReading = { key: string; received: number; data: HostDetails };
function useHostDetails(hostId: string | null, key: string | null) {
  const [reading, setReading] = useState<HostReading | null>(null);
  const requestKey = hostId == null ? '' : JSON.stringify([hostId, key]);
  useEffect(() => {
    if (!hostId) return;
    let stopped = false, timer = 0;
    let controller: AbortController | undefined;
    const fetchDetails = async () => {
      if (document.hidden) { timer = window.setTimeout(fetchDetails, 15_000); return; }
      controller = new AbortController();
      try {
        const url = '/hosts/' + encodeURIComponent(hostId) + (key ? '?q=' + encodeURIComponent(key) : '');
        const data = await zabbixRequest<HostDetails>(url, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]) });
        if (!stopped) setReading({ key: requestKey, received: Date.now() / 1000, data });
      } catch { if (!stopped) setReading(null); }
      finally { if (!stopped) timer = window.setTimeout(fetchDetails, 15_000); }
    };
    void fetchDetails();
    return () => { stopped = true; window.clearTimeout(timer); controller?.abort(); };
  }, [hostId, key, requestKey]);
  return reading?.key === requestKey ? reading : null;
}

type Registration = { key: string; value: number | null };
function useRegistration(siteId: number | null, oltId: number | null, ponId: number | null) {
  const [result, setResult] = useState<Registration | null>(null);
  const key = siteId != null && oltId != null && ponId != null ? [siteId, oltId, ponId].join(':') : '';
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        const params = new URLSearchParams({ days: '7', site_id: String(siteId), pon_id: String(ponId) });
        const response = await fetch('/api/v1/noc/reports/management?' + params, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]), cache: 'no-store', credentials: 'same-origin',
        });
        if (!response.ok) throw new Error();
        const data = await response.json() as { pons?: { pon_id: number; olt_id: number; site_id: number; registered_onus: number }[] };
        const row = data.pons?.find(item => item.pon_id === ponId && item.olt_id === oltId && item.site_id === siteId);
        if (!controller.signal.aborted) {
          setResult({ key, value: row && Number.isSafeInteger(row.registered_onus) && row.registered_onus >= 0 ? row.registered_onus : null });
        }
      } catch { if (!controller.signal.aborted) setResult({ key, value: null }); }
    };
    void load();
    return () => controller.abort();
  }, [key, siteId, oltId, ponId]);
  return result?.key === key ? result.value : null;
}

export function PonMatrix({ inventory, snapshot, stream, monitoring, onClose, onOpenPon }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [chosenOlt, setChosenOlt] = useState<number | null>(null);
  const [chosenPon, setChosenPon] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const index = useMemo(() => inventory ? indexPonMatrix(inventory) : null, [inventory]);
  const olt = index?.olts.find(row => row.id === chosenOlt) ?? index?.olts[0];
  const site = inventory?.sites.find(row => row.id === olt?.site_id);
  const ports = useMemo(() => olt ? index?.byOlt.get(olt.id) ?? [] : [], [index, olt]);
  const selected = ports.find(port => port.id === chosenPon);
  const live = useMemo(() => ponMatrixSnapshot(snapshot, stream, now), [snapshot, stream, now]);
  const host = olt ? monitoredHost(monitoring, olt.id, now) : null;
  const selectedKey = selected?.zabbix_item_key && ['rx_power', 'tx_power'].includes(selected.zabbix_metric_role ?? '')
    && inventory?.ports.filter(port => port.asset_id === selected.asset_id && port.zabbix_item_key === selected.zabbix_item_key).length === 1
    ? selected.zabbix_item_key : null;
  const fetched = useHostDetails(host, selectedKey);
  const details = fetched && now - fetched.received < 20 ? fetched.data : null;
  const registered = useRegistration(olt?.site_id ?? null, olt?.id ?? null, selected?.id ?? null);
  const filtered = ports.filter(port => port.label.toLocaleLowerCase('pt-BR').includes(query.trim().toLocaleLowerCase('pt-BR')));
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const displayed = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const power = selected && selectedKey ? mappedPonPower(details, host, selected, now) : null;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  useEffect(() => {
    const update = () => setNow(Date.now() / 1000);
    const timer = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, []);

  function close() { dialog.current?.close(); onClose(); }
  function openPon(port: Port) {
    if (!olt) return;
    dialog.current?.close();
    onOpenPon({ siteId: olt.site_id, oltId: olt.id, ponId: port.id });
  }
  return <dialog ref={dialog} className="pon-matrix-dialog" aria-labelledby={title} onCancel={event => { event.preventDefault(); close(); }}>
    <header className="pon-matrix-heading">
      <div>
        <h2 id={title}><RadioTower size={23} aria-hidden="true" /> Painel visual das OLTs</h2>
        <p>Estado das PONs, ONUs no caminho cadastrado e ocupação das CTOs. Sem estimativas de potência.</p>
      </div>
      <button type="button" className="inv-secondary" aria-label="Fechar painel das OLTs" onClick={close}><X size={20} /></button>
    </header>
    {!olt && <p role="status">{inventory ? 'Nenhuma OLT cadastrada.' : 'Inventário indisponível.'}</p>}
    {olt && <>
      <div className="pon-matrix-tools">
        <label>OLT
          <select value={olt.id} aria-label="OLT da matriz" onChange={event => { setChosenOlt(Number(event.target.value)); setChosenPon(null); setQuery(''); setPage(0); }}>
            {index?.olts.map(row => <option key={row.id} value={row.id}>{row.code}</option>)}
          </select>
        </label>
        <label>Filtrar portas
          <input value={query} maxLength={120} onChange={event => { setQuery(event.target.value); setPage(0); }} placeholder="Rótulo da porta" />
        </label>
        <span>{site?.code ?? 'Sem POP vinculado'} · {ports.length} PON(s) registrada(s)</span>
        <span className="pon-matrix-feed" data-live={!!live}>
          <Activity size={15} aria-hidden="true" />
          {live ? 'Zabbix ao vivo' : snapshot?.zabbix.mode === 'demo' ? 'Demonstração: leituras omitidas' : 'Telemetria da matriz sem confirmação atual'}
        </span>
      </div>
      <p className="pon-matrix-note">Os totais de ONUs observadas são do caminho óptico cadastrado, não da base inteira da OLT. Um alarme da PON não confirma o estado individual de cada ONU.</p>
      {!ports.length ? <p>Esta OLT não tem portas PON cadastradas.</p> : !displayed.length ? <p>Nenhuma porta corresponde ao filtro.</p> :
        <section className="pon-matrix-grid" aria-label="Matriz de portas PON">{displayed.map(port => {
          const row = ponCard(port, index?.byPon.get(port.id), live);
          const count = onuCounters(details, host, port, now);
          return <article key={port.id} className="pon-matrix-card" data-state={row.state}>
            <button type="button" className="pon-matrix-card-heading" aria-pressed={selected?.id === port.id} onClick={() => setChosenPon(port.id)}>
              <span><i aria-hidden="true" /> PON {port.label}</span><small>{portState[row.state] ?? portState.unavailable}</small>
            </button>
            <dl className="pon-matrix-counts">
              <div><dt>Online</dt><dd>{fmt(row.online)}</dd></div>
              <div><dt>Offline</dt><dd>{fmt(row.offline)}</dd></div>
              <div><dt>Sem leitura</dt><dd>{fmt(row.unknown)}</dd></div>
            </dl>
            <small>{row.known} ONU(s) documentada(s) · {row.ctos} CTO(s)</small>
            <small>Ocupação CTO: {row.capacity.known ? `${row.capacity.occupied}/${row.capacity.total}` : empty}
              {row.capacity.unresolved > 0 && ` · ${row.capacity.unresolved} CTO(s) sem capacidade exclusiva verificada`}</small>
            {(count.online != null || count.offline != null) && <small>Contadores da OLT: {fmt(count.online)} on · {fmt(count.offline)} off</small>}
            <button type="button" className="pon-matrix-map inv-secondary" aria-label={`Ver CTOs da PON ${port.label} no mapa`} onClick={() => openPon(port)}>
              <Crosshair size={15} aria-hidden="true" /> Ver CTOs no mapa
            </button>
      {selected?.id === port.id && <section className="pon-matrix-detail" aria-label="Detalhes da PON selecionada">
        <h3>{olt.code} · PON {port.label}</h3>
        <dl>
          <div><dt>ONUs com registro local de posição</dt><dd>{fmt(registered)}</dd></div>
          <div><dt>Potência monitorada da porta</dt><dd>{power ? `${power.direction} ${decimal.format(power.dbm)} dBm` : 'Sem medição válida'}</dd></div>
          <div><dt>Última medição óptica</dt><dd>{power ? sampleTime(power.observedAt) : empty}</dd></div>
        </dl>
        <small>O registro local de posição não é limite de capacidade nem contagem atual em serviço.
          Só aparecem leituras reais em dBm com chave exata e validade atual do cache.</small>
      </section>}
          </article>;
        })}</section>}
      {pages > 1 && <nav className="pon-matrix-pagination" aria-label="Páginas da matriz">
        <button className="inv-secondary" type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Anterior</button>
        <span>Página {currentPage + 1} de {pages}</span>
        <button className="inv-secondary" type="button" disabled={currentPage + 1 === pages} onClick={() => setPage(currentPage + 1)}>Próxima</button>
      </nav>}

    </>}
  </dialog>;
}

export default PonMatrix;
