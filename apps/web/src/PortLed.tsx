import { useEffect, useMemo, useState } from 'react';
import { externalLinks } from './dioTopology';
import type { Inventory, Port } from './inventory';
import { zabbixRequest } from './monitoring';

export type LedState = 'online' | 'offline' | 'unknown';
type Reading = { port_id: number; state: 'online' | 'offline'; sample_at: number; valid_for_seconds: number };
export type TrafficReading = {port_id:number;direction:'rx'|'tx';bps:number;sample_at:number;valid_for_seconds:number};
type PortStates = { mode: 'live' | 'demo' | null; generated_at: number; ports: Reading[]; traffic?: TrafficReading[] };
export type PortLeds = { states: Map<number, LedState>; connected: Set<number>; mode: PortStates['mode']; traffic?: Map<string,TrafficReading> };

export const ledLabels: Record<LedState, string> = { online: 'Online', offline: 'Offline', unknown: 'Sem leitura válida' };
const activeKinds = new Set(['olt','switch','router','ont','server','equipment']);

export function usePortLeds(data: Inventory, siteId: number): PortLeds {
  const connected = useMemo(() => {
    const devices = new Set(data.assets.filter(asset => asset.site_id === siteId && activeKinds.has(asset.kind)).map(asset => asset.id));
    const eligible = new Set(data.ports.filter(port => devices.has(port.asset_id) && port.editor_fiber_id == null).map(port => port.id));
    return new Set(externalLinks(data).filter(link => link.kind !== 'split')
      .flatMap(link => [link.upstream_port_id, link.downstream_port_id]).filter(id => eligible.has(id)));
  }, [data, siteId]);
  const [status, setStatus] = useState<{ siteId: number; mode: PortStates['mode']; states: Map<number, LedState>; traffic?: Map<string,TrafficReading> }>({
    siteId, mode: null, states: new Map(),
  });
  useEffect(() => {
    let stopped = false;
    let poll = 0, expiry = 0;
    let controller: AbortController | undefined;
    const reset = () => setStatus({ siteId, mode: null, states: new Map() });
    reset();
    const refresh = async () => {
      controller = new AbortController();
      const begun = performance.now();
      try {
        const response = await zabbixRequest<PortStates>(`/port-states?site_id=${siteId}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]),
        });
        if (stopped) return;
        window.clearTimeout(expiry);
        const accepted = response.mode === 'live' || response.mode === 'demo' ? response.ports.filter(row =>
          (row.state === 'online' || row.state === 'offline') && Number.isFinite(row.valid_for_seconds) &&
          row.valid_for_seconds > 0 && row.valid_for_seconds <= 180) : [];
        const rawRates=response.mode==='live' ? (response.traffic??[]).filter(row=>
          (row.direction==='rx'||row.direction==='tx') && Number.isFinite(row.bps)&&row.bps>=0&&row.bps<=Number.MAX_SAFE_INTEGER
          && Number.isFinite(row.sample_at)&&Number.isFinite(row.valid_for_seconds)&&row.valid_for_seconds>0&&row.valid_for_seconds<=180) : [];
        const rateCounts=new Map<string,number>();
        for(const row of rawRates){const key=`${row.port_id}:${row.direction}`;rateCounts.set(key,(rateCounts.get(key)??0)+1);}
        const rates=rawRates.filter(row=>rateCounts.get(`${row.port_id}:${row.direction}`)===1);
        function expire() {
          if (stopped) return;
          // Use monotonic elapsed duration; subtract request transit time conservatively.
          const elapsed = (performance.now() - begun) / 1000;
          const fresh = accepted.filter(row => row.valid_for_seconds > elapsed);
          const states=new Map(fresh.map(row=>[row.port_id,row.state]));
          const freshRates=rates.filter(row=>row.valid_for_seconds>elapsed&&states.get(row.port_id)==='online');
          setStatus({siteId,mode:response.mode,states,traffic:new Map(freshRates.map(row=>[`${row.port_id}:${row.direction}`,row]))});
          const deadlines=[...fresh,...freshRates].map(row=>row.valid_for_seconds);
          if(deadlines.length) expiry=window.setTimeout(expire,Math.max(1,(Math.min(...deadlines)-elapsed)*1000));
        }
        expire();
      } catch {
        if (!stopped) { window.clearTimeout(expiry); reset(); }
      } finally {
        if (!stopped) poll = window.setTimeout(refresh, 15_000);
      }
    };
    if (connected.size) void refresh();
    return () => { stopped = true; controller?.abort(); window.clearTimeout(poll); window.clearTimeout(expiry); };
  }, [siteId, connected]);
  return { connected, states: status.siteId === siteId ? status.states : new Map(), mode: status.siteId === siteId ? status.mode : null, traffic:status.siteId===siteId?status.traffic:undefined };
}

export function portLedState(leds: PortLeds, port: Port): LedState | undefined {
  return leds.connected.has(port.id) ? leds.states.get(port.id) ?? 'unknown' : undefined;
}

export function portHasTraffic(leds: PortLeds, port: Port): boolean {
  return leds.mode === 'live' && portLedState(leds, port) === 'online' &&
    (['rx', 'tx'] as const).some(direction => (leds.traffic?.get(`${port.id}:${direction}`)?.bps ?? 0) > 0);
}

export function PortLed({ state, label, portId, activity = false }: { state: LedState; label?: string; portId?: number; activity?: boolean }) {
  return <span className="port-live-led" data-led-state={state} data-led-port={portId} data-led-activity={state === 'online' && activity}
    title={label ? `${label}: ${ledLabels[state]}` : ledLabels[state]}
    aria-label={label ? `${label}: ${ledLabels[state]}` : ledLabels[state]} role="img" />;
}

export function PortLedLegend({ mode }: { mode: PortStates['mode'] }) {
  return <div className="rack-led-legend" aria-label="Legenda dos LEDs">
    <span><PortLed state="online" /> Online</span><span><PortLed state="offline" /> Offline</span>
    <span><PortLed state="unknown" /> Sem leitura válida</span>
    {mode === 'demo' && <strong>Monitoramento simulado</strong>}
    <small>Somente portas ativas com ligação cadastrada. Verde fixo: UP. Verde piscando no rack: tráfego medido pelo Zabbix.</small>
  </div>;
}
