import { Activity, Bell, Clock3, Gauge, Maximize, Minimize, Monitor, Settings2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Snapshot } from './noc';
import './videoWall.css';

const PREFS_KEY = 'soul.maps.videowall.v1';
const defaults = { layout: 'side', alarms: true, availability: true, backbone: true } as const;
type Preferences = { layout: 'side' | 'bottom'; alarms: boolean; availability: boolean; backbone: boolean };
export type WallSource = 'waiting' | 'live' | 'stale' | 'unavailable' | 'demo';
const sourceLabels: Record<WallSource, string> = {
  waiting: 'Aguardando telemetria', live: 'Zabbix ao vivo', stale: 'Leituras vencidas',
  unavailable: 'Telemetria indisponível', demo: 'Demonstração',
};
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const time = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const withinAge = (at: number, now: number, max: number) => Number.isFinite(at) && at <= now + 60 && now - at < max;
const fmtRate = (bps: number) => `${number.format(bps / (bps >= 1e9 ? 1e9 : 1e6))} ${bps >= 1e9 ? 'Gb/s' : 'Mb/s'}`;
const fmtPercent = (value: number) => `${number.format(value)}%`;
const readPrefs = (): Preferences => {
  try {
    const stored = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return {
      layout: stored?.layout === 'bottom' ? 'bottom' : 'side',
      alarms: stored?.alarms !== false, availability: stored?.availability !== false, backbone: stored?.backbone !== false,
    };
  } catch { return defaults; }
};

export function wallSource(snapshot: Snapshot | null, stream: string, now: number, demoMap: boolean): WallSource {
  if (demoMap || snapshot?.zabbix?.mode === 'demo') return 'demo';
  if (stream === 'connecting') return 'waiting';
  if (stream !== 'live' || !snapshot || !snapshot.zabbix || snapshot.zabbix.state === 'unavailable') return 'unavailable';
  if (snapshot.zabbix.mode !== 'live' || snapshot.zabbix.last_success === null) return 'unavailable';
  if (snapshot.zabbix.state !== 'fresh' || !withinAge(snapshot.generated_at, now, 30) ||
    !withinAge(snapshot.zabbix.last_success, now, 180)) return 'stale';
  return 'live';
}

export function useVideoWallClock(active: boolean) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now() / 1000);
    tick();
    const interval = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', tick); };
  }, [active]);
  return now;
}

type Availability = { availability: number | null; coverage: number | null; until: number };
function useAvailability(site: string, enabled: boolean) {
  const [load, setLoad] = useState<{ site: string; report?: Availability; failure?: true }>({ site: '' });
  useEffect(() => {
    if (!enabled || !site) return;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    const refresh = async () => {
      if (document.hidden || controller) return;
      const current = new AbortController();
      controller = current;
      try {
        const res = await fetch(`/api/v1/noc/reports/management?days=7&site_id=${encodeURIComponent(site)}`, {
          signal: AbortSignal.any([current.signal, AbortSignal.timeout(15_000)]), cache: 'no-store', credentials: 'same-origin',
        });
        if (!res.ok) throw new Error();
        const report = await res.json();
        const row = Array.isArray(report.sites) ? report.sites.find((item: { site_id?: number }) => String(item?.site_id) === site) : null;
        const percent = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
        if (report.source !== 'live' || !row || typeof report.until !== 'number' || !withinAge(report.until, Date.now()/1000, 600)) throw new Error();
        if (!current.signal.aborted) setLoad({ site, report: {
          availability: percent(row.availability_percent) ? row.availability_percent : null,
          coverage: percent(row.coverage_percent) ? row.coverage_percent : null, until: report.until,
        } });
      } catch {
        if (!current.signal.aborted) setLoad({ site, failure: true });
      } finally {
        if (controller === current) controller = undefined;
        if (!current.signal.aborted) timer = window.setTimeout(() => { void refresh(); }, 300_000);
      }
    };
    const visible = () => {
      if (document.hidden || controller) return;
      window.clearTimeout(timer);
      void refresh();
    };
    void refresh();
    document.addEventListener('visibilitychange', visible);
    return () => {
      controller?.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [site, enabled]);
  return load.site === site ? load : null;
}

const cardOptions = [['alarms', 'Alarmes e incidentes'], ['availability', 'Disponibilidade'], ['backbone', 'Tráfego do backbone']] as const;
export function VideoWall({ snapshot, source, now, localMode, onClose, onFit, onSettings }: {
  snapshot: Snapshot | null; source: WallSource; now: number; localMode: boolean;
  onClose: () => void; onFit: () => void; onSettings: (layout: Preferences['layout'], cards: boolean) => void;
}) {
  const [prefs, setPrefs] = useState(readPrefs);
  const [site, setSite] = useState('');
  const [settings, setSettings] = useState(false);
  const [full, setFull] = useState(false);
  const [fullError, setFullError] = useState(false);
  const header = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    onSettings(prefs.layout, prefs.alarms || prefs.availability || prefs.backbone);
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private/restricted browser */ }
  }, [prefs, onSettings]);

  useEffect(() => {
    const target = header.current?.closest('.map-panel');
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus();
    const change = () => setFull(document.fullscreenElement === target);
    document.addEventListener('fullscreenchange', change);
    return () => {
      document.removeEventListener('fullscreenchange', change);
      if (document.fullscreenElement === target && document.exitFullscreen) void document.exitFullscreen().catch(() => undefined);
      window.requestAnimationFrame(() => {
        if (previous?.isConnected && previous.getClientRects().length) previous.focus();
        else {
          const trigger = document.querySelector<HTMLElement>('#maps-menu-trigger');
          if (trigger?.getClientRects().length) trigger.focus();
          else document.querySelector<HTMLElement>('[aria-label="Videowall"]')?.focus();
        }
      });
    };
  }, []);

  async function fullscreen() {
    const target = header.current?.closest('.map-panel');
    try {
      setFullError(false);
      if (document.fullscreenElement === target && document.exitFullscreen) await document.exitFullscreen();
      else if (target?.requestFullscreen) await target.requestFullscreen();
      else setFullError(true);
    } catch { setFullError(true); }
  }
  const real = source === 'live';
  const sites = source !== 'demo' ? snapshot?.sites ?? [] : [];
  const selected = sites.find(row => String(row.id) === site);
  const availability = useAvailability(selected ? site : '', prefs.availability && source !== 'demo');
  const report = availability?.report && withinAge(availability.report.until, now, 600) ? availability.report : null;
  const alarms = real ? snapshot?.alarms ?? [] : [];
  const critical = alarms.filter(alarm => alarm.severity >= 4).length;
  const liveIncidents = real && snapshot?.localization?.mode === 'live' && Array.isArray(snapshot.incidents);
  const incidents = liveIncidents ? (snapshot.incidents ?? [])
    .filter(row => row.mode === 'live' && row.resolved_at === null).sort((a, b) => b.opened_at - a.opened_at) : [];
  const links = real ? (snapshot?.backbone ?? []).filter(row => row.mapping &&
    ['online', 'high'].includes(row.state) && row.rx_bps !== null && Number.isFinite(row.rx_bps) && row.rx_bps >= 0 &&
    row.tx_bps !== null && Number.isFinite(row.tx_bps) && row.tx_bps >= 0 && Number.isFinite(row.capacity_bps) &&
    row.capacity_bps > 0 && Number.isFinite(row.traffic_expires_at) && row.traffic_expires_at! > now)
    .map(row => ({ ...row, load: 100 * Math.max(row.rx_bps!, row.tx_bps!) / row.capacity_bps }))
    .sort((a,b) => b.load - a.load) : [];
  return <>
    <header className="video-wall-bar" ref={header}>
      <div className="video-wall-title"><span className="video-wall-mark"><Monitor size={23} /></span><div>
        <p>SOUL MAPS · OPERAÇÕES DE REDE</p><h1>Videowall NOC</h1>
        <p>Mapa: recorte atual{localMode && ' · Modo local sem login'}</p>
      </div></div>
      <div className="video-wall-status" data-source={source}>
        <span><i />{sourceLabels[source]}</span>
        {real && snapshot?.zabbix.last_success && <small>Coleta: {time.format(snapshot.zabbix.last_success * 1000)}</small>}
        {source === 'demo' && <small>Dados fictícios; sem indicadores operacionais.</small>}
      </div>
      <div className="video-wall-actions">
        <button type="button" onClick={onFit}>Enquadrar rede</button>
        <button type="button" onClick={() => setSettings(value => !value)} aria-expanded={settings} aria-controls="video-wall-settings"><Settings2 size={16} /> Personalizar</button>
        <button type="button" onClick={() => { void fullscreen(); }}>{full ? <Minimize size={16}/> : <Maximize size={16}/>} {full ? 'Janela' : 'Tela cheia'}</button>
        <button type="button" onClick={onClose} ref={closeButton}><X size={16} /> Sair do videowall</button>
      </div>
      {fullError && <p className="video-wall-feedback" role="status">O navegador bloqueou a tela cheia; o painel continua aberto.</p>}
      {settings && <fieldset id="video-wall-settings" className="video-wall-settings">
        <legend>Layout da tela</legend>
        <label>Posição dos cartões<select value={prefs.layout} onChange={event => setPrefs(previous => ({ ...previous, layout: event.target.value === 'bottom' ? 'bottom' : 'side' }))}>
          <option value="side">Na lateral</option><option value="bottom">Na parte inferior</option>
        </select></label>
        {cardOptions.map(([key, label]) => <label key={key}><input type="checkbox" checked={prefs[key]}
          onChange={event => setPrefs(previous => ({...previous, [key]: event.target.checked}))} /> {label}</label>)}
      </fieldset>}
    </header>
    {(prefs.alarms || prefs.availability || prefs.backbone) && <aside className="video-wall-cards" aria-label="Indicadores do videowall">
      {prefs.alarms && <section className="video-wall-card" aria-labelledby="wall-alarms">
        <h2 id="wall-alarms"><Bell size={19} /> Alarmes e incidentes</h2>
        <p className="video-wall-kicker">Toda a rede · atualização automática</p>
        {real ? <>
          <div className="video-wall-stats">
            <div><strong>{alarms.length}</strong><span>Alarmes ativos</span></div>
            <div><strong data-alert={critical > 0}>{critical}</strong><span>Alta ou desastre</span></div>
            <div><strong>{liveIncidents ? `${incidents.length}${incidents.length >= 40 ? '+' : ''}` : '—'}</strong><span>{liveIncidents ? 'Incidentes em aberto no retrato' : 'Incidentes sem fonte real'}</span></div>
          </div>
          {incidents.length > 0 && <ul>{incidents.slice(0, 3).map(row => <li key={row.id}>
            <strong>{row.olt} · PON {row.pon}</strong><span>{row.site_code || 'POP não informado'} · {time.format(row.opened_at * 1000)}</span>
          </li>)}</ul>}
          <small>Contagem de incidentes no retrato recebido; não inclui assinantes.</small>
        </> : <p className="video-wall-empty">{sourceLabels[source]}. Nenhum estado atual confirmado.</p>}
      </section>}
      {prefs.availability && <section className="video-wall-card" aria-labelledby="wall-availability">
        <h2 id="wall-availability"><Gauge size={19} /> Disponibilidade observada</h2>
        <p className="video-wall-kicker">Por POP · 7 dias UTC, dia atual parcial</p>
        <label className="video-wall-scope">POP do videowall<select value={selected ? site : ''} onChange={event => setSite(event.target.value)} disabled={!sites.length}>
          <option value="">Selecionar POP</option>{sites.map(row => <option key={row.id} value={row.id}>{row.code}</option>)}
        </select></label>
        {source === 'demo' ? <p className="video-wall-empty">Sem histórico real em demonstração.</p>
          : !selected ? <p className="video-wall-empty">Selecione um POP com PONs monitoradas.</p>
            : availability?.failure || (availability?.report && !report) ? <p className="video-wall-empty">Histórico indisponível ou vencido.</p>
              : !report ? <p className="video-wall-empty" role="status">Consultando histórico…</p>
                : report.availability === null || report.coverage === null || report.coverage <= 0
                  ? <p className="video-wall-empty">Cobertura insuficiente. Não há intervalo observado suficiente para exibir um percentual.</p>
                  : <>
                    <div className="video-wall-stats">
                      <div><strong>{fmtPercent(report.availability)}</strong><span>Tempo observado</span></div>
                      <div><strong>{fmtPercent(report.coverage)}</strong><span>Cobertura da janela</span></div>
                    </div>
                    <small><Clock3 size={13} /> Até {time.format(report.until * 1000)} (local). {report.coverage < 100 ? 'Cobertura parcial; não representa SLA.' : 'Não representa SLA.'}</small>
                  </>}
      </section>}
      {prefs.backbone && <section className="video-wall-card" aria-labelledby="wall-backbone">
        <h2 id="wall-backbone"><Activity size={19} /> Tráfego do backbone</h2>
        <p className="video-wall-kicker">Toda a rede · enlaces mais carregados</p>
        {!real ? <p className="video-wall-empty">{sourceLabels[source]}.</p>
          : !links.length ? <p className="video-wall-empty">Nenhum enlace com RX e TX válidos.</p>
          : <ul>{links.slice(0, 4).map(row => <li key={row.id}>
            <div className="video-wall-link"><strong>{row.code}</strong><strong data-alert={row.load >= 80}>{fmtPercent(row.load)}</strong></div>
            <meter min={0} max={100} value={Math.min(row.load, 100)} aria-label={`Utilização de ${row.code}`} />
            <span>RX {fmtRate(row.rx_bps!)} · TX {fmtRate(row.tx_bps!)} · Cap. {fmtRate(row.capacity_bps)}</span>
          </li>)}</ul>}
      </section>}
    </aside>}
  </>;
}
