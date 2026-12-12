import { useEffect, useMemo, useState } from 'react';
import { externalLinks } from './dioTopology';
import type { Inventory, Port } from './inventory';
import { zabbixRequest } from './monitoring';

export type LedState = 'online' | 'offline' | 'unknown';
type Reading = { port_id: number; state: 'online' | 'offline'; sample_at: number; valid_for_seconds: number };
type PortStates = { mode: 'live' | 'demo' | null; generated_at: number; ports: Reading[] };
export type PortLeds = { states: Map<number, LedState>; connected: Set<number>; mode: PortStates['mode'] };

export const ledLabels: Record<LedState, string> = { online: 'Online', offline: 'Offline', unknown: 'Sem leitura válida' };
const activeKinds = new Set(['olt','switch','router','ont']);

export function usePortLeds(data: Inventory, siteId: number): PortLeds {
  const connected = useMemo(() => {
    const devices = new Set(data.assets.filter(asset => asset.site_id === siteId && activeKinds.has(asset.kind)).map(asset => asset.id));
    const eligible = new Set(data.ports.filter(port => devices.has(port.asset_id) && port.editor_fiber_id == null).map(port => port.id));
    return new Set(externalLinks(data).filter(link => link.kind !== 'split')
      .flatMap(link => [link.upstream_port_id, link.downstream_port_id]).filter(id => eligible.has(id)));
  }, [data, siteId]);
  const [status, setStatus] = useState<{ siteId: number; mode: PortStates['mode']; states: Map<number, LedState> }>({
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
        function expire() {
          if (stopped) return;
          // Use monotonic elapsed duration; subtract request transit time conservatively.
          const elapsed = (performance.now() - begun) / 1000;
          const fresh = accepted.filter(row => row.valid_for_seconds > elapsed);
          setStatus({ siteId, mode: response.mode, states: new Map(fresh.map(row => [row.port_id, row.state])) });
          if (fresh.length) expiry = window.setTimeout(expire, Math.max(1, (Math.min(...fresh.map(row => row.valid_for_seconds)) - elapsed) * 1000));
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
  return { connected, states: status.siteId === siteId ? status.states : new Map(), mode: status.siteId === siteId ? status.mode : null };
}

export function portLedState(leds: PortLeds, port: Port): LedState | undefined {
  return leds.connected.has(port.id) ? leds.states.get(port.id) ?? 'unknown' : undefined;
}

export function PortLed({ state, label, portId }: { state: LedState; label?: string; portId?: number }) {
  return <span className="port-live-led" data-led-state={state} data-led-port={portId}
    title={label ? `${label}: ${ledLabels[state]}` : ledLabels[state]}
    aria-label={label ? `${label}: ${ledLabels[state]}` : ledLabels[state]} role="img" />;
}

export function PortLedLegend({ mode }: { mode: PortStates['mode'] }) {
  return <div className="rack-led-legend" aria-label="Legenda dos LEDs">
    <span><PortLed state="online" /> Online</span><span><PortLed state="offline" /> Offline</span>
    <span><PortLed state="unknown" /> Sem leitura válida</span>
    {mode === 'demo' && <strong>Monitoramento simulado</strong>}
    <small>Somente portas ativas com ligação cadastrada. LEDs representam estado, não volume de tráfego.</small>
  </div>;
}
