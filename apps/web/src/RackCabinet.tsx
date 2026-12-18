import { useLayoutEffect, useMemo, useState, type CSSProperties } from 'react';
import { EquipmentPhoto, type EquipmentPhotoLookup } from './EquipmentPhoto';
import { inventoryTitles, type Asset, type Inventory, type Port, type RackPlacement } from './inventory';
import './rackCabinet.css';
import {FlowPulses} from './RackFlow';
import { hasCopperModule } from './cabling';
import { rackModuleLabel, rackPanelPorts } from './rackPanelGeometry';
import { duplexBranches, type Flow } from './rackFlowModel';
import { PortLed, portLedState, portHasTraffic, type PortLeds } from './PortLed';

type CabinetPlacement = RackPlacement & { asset: Asset; local?: boolean };
type Face = 'front' | 'rear';
const u = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
// IEC/EIA mounting width (19 in) and nominal rack-unit height.
const rackPanelRatio = 482.6 / 44.45;
const rackSideRatio = 1.25;
const rackFrameRatio = rackPanelRatio + rackSideRatio * 2;
const desktopUnitHeight = 34;
const idealCabinetWidth = Math.ceil(desktopUnitHeight * rackFrameRatio) + 14;

function SchematicChassis({ kind }: { kind: Asset['kind'] }) {
  return <span className="rack-cabinet-chassis" data-device-kind={kind} aria-hidden="true">
    <span className="rack-cabinet-vents" />
  </span>;
}

type Point = { x: number; y: number };
type PanelCord = { id: number; a: number; b: number; rx?: number; active?: number };

// Layout offsets are measured before the cabinet's 3D transform.
function panelOffset(element: HTMLElement, panel: HTMLElement): Point | undefined {
  let x = 0, y = 0;
  let current = element;
  while (current !== panel) {
    const parent = current.offsetParent;
    if (!(parent instanceof HTMLElement)) return;
    x += current.offsetLeft + parent.clientLeft;
    y += current.offsetTop + parent.clientTop;
    current = parent;
  }
  return { x, y };
}

function CabinetCords({ panel, cords, height, selectedLinkId, focus, flows, animate, onFlow }: {
  panel: HTMLDivElement; cords: PanelCord[]; height: number; selectedLinkId?: number; focus: boolean; flows?: Map<number,Flow>; animate?: boolean; onFlow?: (id:number)=>void;
}) {
  const [geometry, setGeometry] = useState({ width: 0, sockets: new Map<number, Point>() });
  useLayoutEffect(() => {
    const el = panel;
    const measure = () => {
      const sockets = new Map<number, Point>();
      for (const socket of el.querySelectorAll<HTMLElement>('[data-cabinet-socket]')) {
        const strip = socket.closest<HTMLElement>('.rack-cabinet-port-strip');
        const point = panelOffset(socket, el);
        const start = strip && panelOffset(strip, el);
        const chip = socket.parentElement;
        const chipStart = chip && panelOffset(chip, el);
        if (!point || !socket.offsetWidth ||
            (strip && (!start || !chip || !chipStart || chipStart.x + chip.offsetWidth > start.x + strip.clientWidth)) ||
            point.y + socket.offsetHeight > el.clientHeight) continue;
        sockets.set(Number(socket.dataset.cabinetSocket), {
          x: point.x + socket.offsetWidth / 2, y: point.y + socket.offsetHeight / 2,
        });
      }
      const width = el.clientWidth;
      setGeometry(current => current.width === width && current.sockets.size === sockets.size &&
        [...sockets].every(([id, point]) => current.sockets.get(id)?.x === point.x && current.sockets.get(id)?.y === point.y)
        ? current : { width, sockets });
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    // A failed photo can replace itself with a schematic and new sockets.
    const mutation = new MutationObserver(measure);
    mutation.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'data-opposite', 'data-rack-calibrated'] });
    return () => { resize.disconnect(); mutation.disconnect(); };
  }, [panel]);

  const { width, sockets } = geometry;
  if (!width) return null;
  const hasSelection = focus || cords.some(cord => cord.id === selectedLinkId);
  return <svg className="rack-cabinet-cords" data-highlight-active={hasSelection} viewBox={`0 0 ${width} ${height}`} aria-hidden={onFlow?undefined:true}>
    {cords.map(({ id, a, b, rx, active }, index) => {
      const flow = flows?.get(id);
      const pair = rx == null ? undefined : duplexBranches(flow, active === a);
      const legs = [{ from: a, to: b, flow: pair?.tx ?? flow, rx: false },
        ...(rx != null && active != null ? [{ from: active, to: rx, flow: pair?.rx, rx: true }] : [])];
      const points = legs.map(leg => ({ ...leg, start: sockets.get(leg.from), end: sockets.get(leg.to) }));
      // Never put the plug on an arbitrary point of an equipment photo.
      if (points.some(leg => !leg.start || !leg.end)) return null;
      return <g key={id} data-cord-selected={id === selectedLinkId}>
        {points.map(({ from, to, start, end, flow: legFlow, rx: isRx }) => {
          if (!start || !end) return null;
          const lane = Math.min(width - 4, Math.max(start.x, end.x) + Math.min(width * .24, 25 + (index % 7) * 7 + (isRx ? 6 : 0)));
          const middle = (start.y + end.y) / 2;
          const route = `M ${start.x} ${start.y} C ${lane} ${start.y}, ${lane} ${start.y}, ${lane} ${middle} C ${lane} ${end.y}, ${lane} ${end.y}, ${end.x} ${end.y}`;
          return <g key={isRx ? 'rx' : 'main'}>
            <path className="rack-cabinet-cord-outline" d={route} vectorEffect="non-scaling-stroke" />
            <path data-cabinet-cord={isRx ? undefined : id} data-cabinet-duplex-rx={isRx ? id : undefined}
              data-from-port={from} data-to-port={to} data-active={id === selectedLinkId} data-flow-state={legFlow?.state ?? 'unknown'} d={route} vectorEffect="non-scaling-stroke" />
            <FlowPulses flow={legFlow} d={route} enabled={Boolean(animate)} />
            {!isRx && flow && onFlow && <path d={route} data-flow-hit={id} role="button" tabIndex={0} aria-label={`Tráfego: ${flow.a} ↔ ${flow.b}`}
              onClick={() => onFlow(id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onFlow(id); } }} />}
            <circle cx={start.x} cy={start.y} r="2.4" />
            <circle cx={end.x} cy={end.y} r="2.4" />
          </g>;
        })}
      </g>;
    })}
  </svg>;
}

export function RackCabinet({ data, rack, placements, units, start, descending, face, angled, turn, closed, showCords, photoFor, onSelect, leds, selectedAssetId, selectedPortId, selectedLinkId, peerAssetId, focusedPorts, flows, animate, onFlow }: {
  data: Inventory; rack: Asset; leds: PortLeds; placements: CabinetPlacement[]; units: number[]; start: number; descending: boolean;
  face: Face; angled: boolean; turn: number; closed: boolean; showCords: boolean;
  photoFor: EquipmentPhotoLookup; onSelect: (id: number) => void;
  selectedAssetId?: number | null; selectedPortId?: number; selectedLinkId?: number; peerAssetId?: number; focusedPorts?: number[];
  flows?: Map<number,Flow>; animate?: boolean; onFlow?: (id:number)=>void;
}) {
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const [interior, setInterior] = useState<HTMLDivElement | null>(null);
  const [unitHeight, setUnitHeight] = useState(desktopUnitHeight);
  useLayoutEffect(() => {
    if (!interior) return;
    const measure = () => {
      // Layout widths exclude transforms: scale the horizontal and vertical axes
      // together, even on mobile and with the cabinet door closed.
      const available = interior.clientWidth;
      if (available > 0) setUnitHeight(Math.min(desktopUnitHeight, available / rackFrameRatio));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(interior);
    return () => observer.disconnect();
  }, [interior]);
  const height = units.length;
  const pixels = height * unitHeight;
  const topFor = (unit: number, occupied: number) =>
    (descending ? unit - start : start + height - unit - occupied) * unitHeight;
  const portsByAsset = useMemo(() => {
    const ports = new Map<number, Port[]>();
    for (const port of data.ports) {
      if (port.editor_fiber_id != null) continue;
      const list = ports.get(port.asset_id) ?? [];
      list.push(port);
      ports.set(port.asset_id, list);
    }
    for (const list of ports.values()) list.sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { numeric: true }));
    return ports;
  }, [data.ports]);
  const focus = new Set(focusedPorts);
  const mountedHere = placements.filter(p => p.face === face);
  const portAssets = new Map(mountedHere.flatMap(p => (portsByAsset.get(p.asset_id) ?? []).map(port => [port.id, p.asset_id])));
  const cords: PanelCord[] = data.links.flatMap(link => {
    if (link.kind === 'split') return [];
    const a = link.upstream_port_id, b = link.downstream_port_id;
    const from = portAssets.get(a), to = portAssets.get(b);
    if (from == null || to == null || from === to) return [];
    const rx = link.secondary_dio_port_id;
    if (rx == null) return [{ id: link.id, a, b }];
    const rxAsset = portAssets.get(rx);
    if (rx === a || rx === b || rxAsset !== from && rxAsset !== to) return [];
    return [{ id: link.id, a, b, rx, active: rxAsset === from ? b : a }];
  });
  const cordPorts = new Set(cords.flatMap(cord => cord.rx == null ? [cord.a, cord.b] : [cord.a, cord.b, cord.rx]));
  const front = face === 'front';
  const fullCount = placements.reduce((total, placement) => total + placement.height, 0);
  const free = Math.max(0, height - fullCount);
  const faceLabel = front ? 'Vista frontal do rack' : 'Vista traseira do rack';

  return <div className="rack-cabinet-stage" data-angled={angled}
    style={{ '--cabinet-body-height': `${pixels}px`, '--rack-u': `${unitHeight}px`,
      '--rack-ideal-width': `${idealCabinetWidth}px`, '--rack-panel-fr': `${rackPanelRatio}fr`, '--rack-side-fr': `${rackSideRatio}fr`,
    } as CSSProperties}>
    <div className="rack-cabinet" data-closed={closed} data-face={face} data-angled={angled}
      style={{ '--cabinet-turn': `${turn}deg` } as CSSProperties} role="region" aria-label={faceLabel}>
      <div className="rack-cabinet-cap" aria-hidden="true" />
      <header className="rack-cabinet-nameplate">
        <div><small>GABINETE · {front ? 'FRENTE' : 'TRASEIRA'}</small><strong>{rack.code}</strong></div>
        <span>{u(height)} U · {u(free)} U livres</span>
      </header>
      <div className="rack-cabinet-interior" ref={setInterior} style={{ height: pixels }}>
        {closed ? <div className="rack-cabinet-door" aria-label="Porta do gabinete fechada">
          <span className="rack-cabinet-door-mesh" /><span className="rack-cabinet-handle" />
        </div> : <>
          <div className="rack-cabinet-rail rack-cabinet-rail-left" aria-hidden="true">
            {units.map(unit => <span key={unit}>U{u(unit)}</span>)}
          </div>
          <div className="rack-cabinet-bays" ref={setPanel}>
            <div className="rack-cabinet-empty" aria-hidden="true">
              {units.map(unit => <span key={unit} />)}
            </div>
            {placements.map(p => {
              const unit = p.unit!;
              const sameFace = p.face === face;
              const description = !sameFace ? (p.face ? 'Ocupado pela outra face' : 'Face de montagem não informada') : p.local ? 'Local' : 'NetBox';
              const ports = portsByAsset.get(p.asset_id) ?? [];
              const visual = sameFace && front ? photoFor(p.asset) : undefined;
              const connectedPorts = sameFace ? ports.filter(port => focus.has(port.id) || leds.connected.has(port.id) || (showCords && cordPorts.has(port.id))) : [];
              const panelPorts = rackPanelPorts(visual, ports);
              const calibratedIds = new Set(panelPorts.map(({ port }) => port.id));
              return <button type="button" key={p.asset_id} className="rack-cabinet-device"
                data-rack-device-id={p.asset_id} aria-pressed={selectedAssetId === p.asset_id}
                data-rack-muted={focus.size > 0 && (!sameFace || !ports.some(port => focus.has(port.id)))}
                data-rack-peer={sameFace && peerAssetId === p.asset_id} data-opposite={!sameFace} data-half={p.height < 1} data-olt-reference={Boolean(visual?.panel && !visual.has_image)}
                style={{ top: topFor(unit, p.height), height: p.height * unitHeight, '--rack-device-height': `${p.height * unitHeight}px` } as CSSProperties}
                title={`${p.asset.code} · ${description}${(visual?.panel || visual?.networkPanel || visual?.auxiliaryPanel) && !visual.has_image ? ' · imagem de referência' : ''}`} onClick={() => onSelect(p.asset_id)}
                aria-label={`${p.asset.code} · ${description} · U${u(unit)} · ${u(p.height)}U`}>
                {sameFace ? <EquipmentPhoto template={visual} className="rack-cabinet-photo" fitRack>
                  <SchematicChassis kind={p.asset.kind} />
                </EquipmentPhoto> : <span className="rack-cabinet-blocked" aria-hidden="true" />}
                {panelPorts.length > 0 && <span className="rack-calibrated-panel">
                  <span className="rack-calibrated-image-frame">
                    {panelPorts.map(({ port, x, y }) => {
                      const label = rackModuleLabel(port);
                      const led = portLedState(leds, port);
                      return <span key={port.id} className="rack-calibrated-port" data-calibrated-port={port.id}
                        data-socket-selected={port.id === selectedPortId} data-socket-focused={focus.has(port.id)} data-socket-muted={focus.size > 0 && !focus.has(port.id)}
                        title={label ? `${port.label} · módulo cadastrado: ${label}` : port.label}
                        aria-label={label ? `${port.label} · módulo cadastrado: ${label}` : port.label}
                        style={{ left: `${x}%`, top: `${y - 12}%` }}>
                        {label && <span className="rack-qsfp-module" data-rack-module={port.id}
                          data-duplex-lc={/^LC[-\s/]/i.test(port.cabling?.connector || port.connector || '') && port.cabling?.form === 'DUPLEX'}
                          aria-hidden="true"><i /><i /></span>}
                        <i className="rack-calibrated-jack" data-cabinet-socket={port.id} aria-hidden="true" />
                        {led && <PortLed state={led} label={port.label} portId={port.id}
                          activity={Boolean(animate) && portHasTraffic(leds, port)} />}
                      </span>;
                    })}
                  </span>
                </span>}
                {connectedPorts.length > 0 && <span className="rack-cabinet-port-strip" data-port-led-strip={p.asset_id}
                  aria-label="Portas identificadas no esquema, sem calibração da foto">
                  {connectedPorts.map(port => {
                    const led = portLedState(leds, port);
                    return <span key={port.id} className="rack-cabinet-port-chip" title={port.label}
                      data-photo-fallback={calibratedIds.has(port.id) || undefined} data-socket-selected={port.id === selectedPortId} data-socket-focused={focus.has(port.id)} data-socket-muted={focus.size > 0 && !focus.has(port.id)}>
                      <i className="rack-cabinet-jack" data-cabinet-socket={port.id} data-rack-rj45={hasCopperModule(port) || undefined} aria-hidden="true" />
                      <b>{port.label}</b>{led && <PortLed state={led} label={port.label} portId={port.id}
                        activity={Boolean(animate) && portHasTraffic(leds, port)} />}
                    </span>;
                  })}
                </span>}
                <span className="rack-cabinet-ear rack-cabinet-ear-left" aria-hidden="true" />
                <span className="rack-cabinet-ear rack-cabinet-ear-right" aria-hidden="true" />
                <span className="rack-cabinet-device-label">
                  <strong>{p.asset.code}</strong>
                  <small>{!sameFace ? description : [p.asset.vendor, p.asset.model].filter(Boolean).join(' ') || inventoryTitles[p.asset.kind]}</small>
                </span>
              </button>;
            })}
            {panel && showCords && cords.length > 0 && <CabinetCords panel={panel} cords={cords} height={pixels} selectedLinkId={selectedLinkId} focus={focus.size > 0} flows={flows} animate={animate} onFlow={onFlow} />}
          </div>
          <div className="rack-cabinet-organizer rack-cabinet-rail rack-cabinet-rail-right" aria-hidden="true">
            {units.map(unit => <span key={unit}>U{u(unit)}</span>)}
          </div>
        </>}
      </div>
      <footer className="rack-cabinet-foot">
        {closed ? 'Porta fechada' : `${mountedHere.length} montados nesta face${showCords ? ` · ${cords.length} ${cords.length === 1 ? 'ligação nesta face' : 'ligações nesta face'}` : ''}`}
      </footer>
      <div className="rack-cabinet-plinth" aria-hidden="true"><i /><i /></div>
    </div>
  </div>;
}
