import { Activity, ArrowDown, ArrowUp, Bell, Cable, Gauge, House, LayoutDashboard, RadioTower, Settings2, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Inventory } from './inventory';
import type { NetworkTarget } from './networkInspectorModel';
import type { Snapshot } from './noc';
import { useVideoWallClock, wallSource } from './VideoWall';
import {
  dashboardInventory, dashboardLive, parseStartPreferences, readStartPreferences, startCards, writeStartPreferences,
  type StartCard,
} from './startDashboardModel';
import './startDashboard.css';

type Props = {
  inventory: Inventory | null;
  snapshot: Snapshot | null;
  stream: string;
  demoMap?: boolean;
  openAtStartup: boolean;
  onStartupChange: (enabled: boolean) => void;
  onClose: () => void;
  onInspect?: (target: NetworkTarget) => void;
  onOpenNoc?: () => void;
};
const labels = { pops: 'Saúde dos POPs', pons: 'Estado das PONs', backbone: 'Utilização do backbone', incidents: 'Incidentes ativos', capacity: 'Capacidade das CTOs' };
const icons = { pops: House, pons: RadioTower, backbone: Cable, incidents: Bell, capacity: Gauge };
const feeds = { live: 'Zabbix ao vivo', stale: 'Telemetria vencida', unavailable: 'Telemetria indisponível', waiting: 'Aguardando telemetria', demo: 'Demonstração • telemetria omitida' };
const fmt = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const prettyRate = (n: number) => n >= 1e9 ? `${fmt.format(n / 1e9)} Gb/s` : `${fmt.format(n / 1e6)} Mb/s`;
const time = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const region = (site: number | null, current: number | null) => current === null || site === current;

export function StartDashboard({ inventory, snapshot, stream, demoMap = false, openAtStartup, onStartupChange, onClose, onInspect, onOpenNoc }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const settingsId = useId();
  const [settings, setSettings] = useState(false);
  const [preferences, setPreferences] = useState(readStartPreferences);
  const [site, setSite] = useState<number | null>(null);
  const [allPons, setAllPons] = useState(false);
  const [ponPage, setPonPage] = useState(0);
  const now = useVideoWallClock(true);
  const feed = wallSource(snapshot, stream, now, demoMap);
  const live = feed === 'live' ? snapshot : null;
  const model = useMemo(() => dashboardInventory(demoMap ? null : inventory, live), [inventory, demoMap, live]);
  const selectedSite = site !== null && model.sites.has(site) ? site : null;
  const visible = dashboardLive(model, live, now);
  const sites = visible.sites.filter(row => region(row.id, selectedSite));
  const pons = visible.pons.filter(row => region(row.siteId, selectedSite));
  const ponPriority = { offline: 0, affected: 1, online: 2, unknown: 3 };
  const ponNames = { offline: 'Offline', affected: 'Afetada', online: 'Online', unknown: 'Indefinida' };
  const rankedPons = [...pons].sort((a, b) => ponPriority[a.state] - ponPriority[b.state] || a.id - b.id);
  const featuredPons = rankedPons.filter(row => row.state === 'affected' || row.state === 'offline').slice(0, 5);
  const ponPageIndex = Math.min(ponPage, Math.max(0, Math.ceil(pons.length / 12) - 1));
  const showPons = allPons ? rankedPons.slice(ponPageIndex * 12, ponPageIndex * 12 + 12) : featuredPons;
  const onlinePons = pons.filter(row => row.state === 'online').length;
  const offlinePons = pons.filter(row => row.state === 'offline').length;
  const affectedPons = pons.filter(row => row.state === 'affected').length;
  const incidents = model.mappedIncidents.filter(row => region(row.siteId, selectedSite)).sort((a, b) => b.openedAt - a.openedAt);
  const capacity = model.capacity.filter(row => region(row.siteId, selectedSite));
  const observedCapacity = capacity.filter(row => row.total !== null);
  const totalCapacity = observedCapacity.reduce((sum, row) => sum + (row.total ?? 0), 0);
  const occupiedCapacity = observedCapacity.reduce((sum, row) => sum + row.occupied, 0);
  const links = visible.links.filter(row => selectedSite === null || row.sites.includes(selectedSite));
  const unavailable = <p className="start-dashboard-note">Sem leitura operacional atual. Ausência de dados não significa ausência de falhas.</p>;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  useEffect(() => { writeStartPreferences(preferences); }, [preferences]);
  const close = () => { dialog.current?.close(); onClose(); };
  const inspect = (target: NetworkTarget) => { dialog.current?.close(); onInspect?.(target); };
  const noc = () => { dialog.current?.close(); onOpenNoc?.(); };
  const move = (index: number, direction: number) => {
    setPreferences(current => {
      const other = index + direction;
      if (other < 0 || other >= current.order.length) return current;
      const order = [...current.order];
      [order[index], order[other]] = [order[other], order[index]];
      return { ...current, order };
    });
  };

  const inspectRow = (label: string, value: string, target?: NetworkTarget, tone?: string) =>
    <li key={target ? `${target.kind}:${target.id}` : label}>
      {target && onInspect
        ? <button data-tone={tone} type="button" onClick={() => inspect(target)}><span>{label}</span><strong>{value}</strong></button>
        : <div data-tone={tone}><span>{label}</span><strong>{value}</strong></div>}
    </li>;
  const cardBodies: Record<StartCard, ReactNode> = {
    pops: <>
      <p className="start-dashboard-metric">{sites.length}<span> POPs cadastrados no recorte</span></p>
      {sites.length > 0 && <ul>{[...sites].sort((a, b) => b.affected - a.affected || a.code.localeCompare(b.code, 'pt-BR')).slice(0, 6).map(row => {
        const status = !live ? 'Sem leitura atual' : row.affected ? `${row.affected} sinal(is) de falha`
          : row.observed ? `${row.online} PON(s) online${row.unknown ? ` · ${row.unknown} sem estado` : ''}` : 'Sem confirmação de estado';
        return inspectRow(row.code, status, { kind: 'site', id: row.id }, row.affected ? 'danger' : undefined);
      })}</ul>}
      {sites.length > 6 && <p className="start-dashboard-note">Seis POPs em destaque. Escolha um POP para ver o detalhe.</p>}
    </>,
    pons: <>
      <p className="start-dashboard-metric">{pons.length}<span> portas PON cadastradas</span></p>
      {live && pons.length ? <>
        <dl className="start-dashboard-counts"><div><dt>Online</dt><dd>{onlinePons}</dd></div>
          <div><dt>Offline</dt><dd>{offlinePons}</dd></div><div><dt>Afetadas</dt><dd>{affectedPons}</dd></div>
          <div><dt>Indefinidas</dt><dd>{pons.length - onlinePons - offlinePons - affectedPons}</dd></div></dl>
      </> : !live ? unavailable : <p className="start-dashboard-note">Nenhuma porta PON neste recorte.</p>}
      {showPons.length > 0 && <ul>{showPons.map(row => inspectRow(`${row.oltCode} / ${row.label}`, ponNames[row.state],
        { kind: 'port', id: row.id }, row.state === 'offline' || row.state === 'affected' ? 'danger' : undefined))}</ul>}
      {pons.length > 0 && <div className="start-dashboard-pon-actions">
        <button type="button" className="inv-secondary" aria-expanded={allPons} onClick={() => { setAllPons(!allPons); setPonPage(0); }}>
          {allPons ? 'Ocultar lista completa' : 'Consultar portas cadastradas'}
        </button>
        {allPons && pons.length > 12 && <>
          <button type="button" className="inv-secondary" disabled={ponPageIndex === 0} onClick={() => setPonPage(ponPageIndex - 1)}>Anteriores</button>
          <button type="button" className="inv-secondary" disabled={(ponPageIndex + 1) * 12 >= pons.length}
            onClick={() => setPonPage(ponPageIndex + 1)}>Próximas</button>
        </>}
      </div>}
    </>,
    backbone: !live ? unavailable : <>
      {links.length > 0 ? <>
        <ul>{links.slice(0, 5).map(row => <li key={row.id}>
          <div data-tone={row.load >= .8 ? 'warning' : undefined}><span>{row.code}</span><strong>{fmt.format(row.load * 100)}%</strong></div>
          <small>RX {prettyRate(row.rx)} · TX {prettyRate(row.tx)}</small>
          {onInspect && row.sites.length > 0 && <button type="button" aria-label={`Explorar POP de ${row.code}`}
            onClick={() => inspect({ kind: 'site', id: row.sites.includes(selectedSite ?? -1) ? selectedSite! : row.sites[0] })}>
            Explorar POP<span aria-hidden="true"> ↗</span>
          </button>}
        </li>)}</ul>
        <p className="start-dashboard-note">Carga = maior leitura de RX ou TX ÷ capacidade cadastrada. Somente amostras válidas.</p>
      </> : <p className="start-dashboard-note">Sem enlaces com tráfego confirmado neste recorte.</p>}
    </>,
    incidents: !live ? unavailable : <>
      {incidents.length > 0 ? <>
        <p className="start-dashboard-metric">{incidents.length}<span> incidentes abertos no retrato recebido</span></p>
        <ul>{incidents.slice(0, 5).map(row => <li key={row.id}>
          {onInspect ? <button type="button" onClick={() => inspect({ kind: 'port', id: row.ponId })}><span>{row.label}</span><strong>#{row.id}</strong></button>
            : <div><span>{row.label}</span><strong>#{row.id}</strong></div>}
          <small>Abertura: {time.format(row.openedAt * 1000)}</small>
        </li>)}</ul>
      </> : <p className="start-dashboard-note">Nenhum incidente aberto com PON cadastrada no retrato recebido.</p>}
    </>,
    capacity: <>
      <p className="start-dashboard-metric">{totalCapacity > 0 ? `${occupiedCapacity}/${totalCapacity}` : '—'}
        <span> portas ocupadas / capacidade conhecida</span></p>
      <p className="start-dashboard-note">{observedCapacity.length} CTO(s) com capacidade documentada
        {capacity.length > observedCapacity.length && ` · ${capacity.length - observedCapacity.length} sem capacidade registrada`}.</p>
      {!!observedCapacity.length && <ul>{[...observedCapacity].sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0)).slice(0, 5).map(row =>
        inspectRow(row.code, `${row.occupied}/${row.total}`, { kind: 'asset', id: row.id }, (row.ratio ?? 0) >= .8 ? 'warning' : undefined))}</ul>}
    </>,
  };

  return <dialog ref={dialog} className="start-dashboard" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close(); }}>
    <header className="start-dashboard-head">
      <div><small>VISÃO OPERACIONAL</small><h2 id={titleId}><LayoutDashboard size={22} aria-hidden="true" /> Painel inicial</h2>
        <p>Inventário e telemetria da rede, conforme o recorte escolhido.</p></div>
      <button className="inv-secondary" type="button" aria-label="Fechar painel inicial" onClick={close}><X size={20} /></button>
    </header>
    <div className="start-dashboard-toolbar">
      <label>POP do painel <select aria-label="POP do painel" value={selectedSite ?? ''} onChange={event => { setSite(event.target.value ? Number(event.target.value) : null); setPonPage(0); }}>
        <option value="">Toda a rede</option>
        {[...model.sites.values()].sort((a, b) => a.code.localeCompare(b.code, 'pt-BR')).map(row =>
          <option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}
      </select></label>
      <span className="start-dashboard-feed" data-live={feed === 'live' || undefined}><Activity size={15} aria-hidden="true" />{feeds[feed]}</span>
      {onOpenNoc && <button type="button" className="inv-secondary" onClick={noc}>Abrir painel NOC</button>}
      <button type="button" className="inv-secondary" aria-expanded={settings} aria-controls={settingsId} onClick={() => setSettings(!settings)}>
        <Settings2 size={16} aria-hidden="true" /> Personalizar
      </button>
    </div>
    {settings && <section className="start-dashboard-settings" id={settingsId} aria-label="Personalização do painel inicial">
      <div>
        <label><input type="checkbox" checked={openAtStartup} onChange={event => onStartupChange(event.target.checked)} /> Abrir ao iniciar neste navegador</label>
        <label>Layout <select aria-label="Layout do painel" value={preferences.layout} onChange={event =>
          setPreferences(current => ({ ...current, layout: event.target.value === 'stack' ? 'stack' : 'grid' }))}>
          <option value="grid">Grade</option><option value="stack">Lista</option>
        </select></label>
        <button type="button" className="inv-secondary" onClick={() => setPreferences(parseStartPreferences(null))}>Restaurar cartões</button>
      </div>
      <ol>{preferences.order.map((key, index) => {
        const hidden = preferences.hidden.includes(key);
        return <li key={key}>
          <label><input type="checkbox" checked={!hidden} disabled={!hidden && preferences.hidden.length === startCards.length - 1}
            onChange={() => setPreferences(current => ({ ...current, hidden: hidden ? current.hidden.filter(card => card !== key) : [...current.hidden, key] }))} /> {labels[key]}</label>
          <button type="button" className="inv-secondary" disabled={index === 0} aria-label={`Mover ${labels[key]} para cima`} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
          <button type="button" className="inv-secondary" disabled={index === startCards.length - 1} aria-label={`Mover ${labels[key]} para baixo`} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
        </li>;
      })}</ol>
    </section>}
    {!inventory || demoMap ? <p className="start-dashboard-empty" role="status">Inventário operacional indisponível. O painel não apresenta indicadores fictícios.</p>
      : <div className="start-dashboard-grid" data-layout={preferences.layout}>
        {preferences.order.filter(key => !preferences.hidden.includes(key)).map(key => {
          const Icon = icons[key];
          return <section key={key} className="start-dashboard-card" aria-label={labels[key]}><h3><Icon size={19} aria-hidden="true" />{labels[key]}</h3>{cardBodies[key]}</section>;
        })}
      </div>}
  </dialog>;
}
export default StartDashboard;
