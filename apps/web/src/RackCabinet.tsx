import { useLayoutEffect, useMemo, useState, type CSSProperties } from 'react';
import { EquipmentPhoto, type EquipmentPhotoLookup } from './EquipmentPhoto';
import { inventoryTitles, type Asset, type Inventory, type Port, type RackPlacement } from './inventory';
import './rackCabinet.css';
import {FlowPulses} from './RackFlow';
import type {Flow} from './rackFlowModel';
import { PortLed, portLedState, type PortLeds } from './PortLed';

type CabinetPlacement = RackPlacement & { asset: Asset; local?: boolean };
type Face = 'front' | 'rear';
const u = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
// IEC/EIA mounting width (19 in) and nominal rack-unit height.
const rackPanelRatio = 482.6 / 44.45;
const rackSideRatio = 1.25;
const rackFrameRatio = rackPanelRatio + rackSideRatio * 2;
const desktopUnitHeight = 34;
const idealCabinetWidth = Math.ceil(desktopUnitHeight * rackFrameRatio) + 14;

function SchematicChassis({ kind, ports, selectedPortId }: { kind: Asset['kind']; ports: Port[]; selectedPortId?: number }) {
  return <span className="rack-cabinet-chassis" data-device-kind={kind} aria-hidden="true">
    <span className="rack-cabinet-vents" />
    {ports.length > 0 && <span className="rack-cabinet-sockets">
      {ports.slice(0, 24).map(port => <i key={port.id} data-port-kind={port.kind} data-cabinet-socket={port.id} data-socket-selected={port.id === selectedPortId} />)}
    </span>}
  </span>;
}

type Point = { x: number; y: number };
type PanelCord = { id: number; a: number; b: number; duplex?: boolean; y: number; z: number };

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

function CabinetCords({ panel, cords, height, selectedLinkId, flows, animate, onFlow }: {
  panel: HTMLDivElement; cords: PanelCord[]; height: number; selectedLinkId?: number; flows?: Map<number,Flow>; animate?: boolean; onFlow?: (id:number)=>void;
}) {
  const [geometry, setGeometry] = useState({ width: 0, sockets: new Map<number, Point>() });
  useLayoutEffect(() => {
    const el = panel;
    const measure = () => {
      const sockets = new Map<number, Point>();
      for (const socket of el.querySelectorAll<HTMLElement>('[data-cabinet-socket]')) {
        const strip = socket.parentElement;
        const point = panelOffset(socket, el);
        const start = strip && panelOffset(strip, el);
        if (!point || !start || !strip || point.x + socket.offsetWidth > start.x + strip.clientWidth) continue;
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
    mutation.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'data-opposite'] });
    return () => { resize.disconnect(); mutation.disconnect(); };
  }, [panel]);

  const { width, sockets } = geometry;
  if (!width) return null;
  const fallbackX = Math.min(22, width * .13);
  const hasSelection = cords.some(cord => cord.id === selectedLinkId);
  return <svg className="rack-cabinet-cords" data-highlight-active={hasSelection} viewBox={`0 0 ${width} ${height}`} aria-hidden={onFlow?undefined:true}>
    {cords.map(({ id, a, b, duplex, y, z }, index) => {
      const start = sockets.get(a) ?? { x: fallbackX, y };
      const end = sockets.get(b) ?? { x: fallbackX, y: z };
      const lane = Math.min(width - 4, Math.max(start.x, end.x) + Math.min(width * .24, 25 + (index % 7) * 7));
      const middle = (start.y + end.y) / 2;
      const route = `M ${start.x} ${start.y} C ${lane} ${start.y}, ${lane} ${start.y}, ${lane} ${middle} C ${lane} ${end.y}, ${lane} ${end.y}, ${end.x} ${end.y}`;
      const flow=flows?.get(id);
      return <g key={id} data-cord-selected={id === selectedLinkId}>
        <path className="rack-cabinet-cord-outline" d={route} vectorEffect="non-scaling-stroke" />
        <path data-cabinet-cord={id} data-active={id === selectedLinkId} data-flow-state={flow?.state} d={route} vectorEffect="non-scaling-stroke" />
        <FlowPulses flow={flow} d={route} enabled={Boolean(animate) && !duplex} />
        {flow&&onFlow&&<path d={route} data-flow-hit={id} role="button" tabIndex={0} aria-label={`Tráfego: ${flow.a} ↔ ${flow.b}`}
          onClick={()=>onFlow(id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onFlow(id);}}}/>}
        {sockets.has(a) && <circle cx={start.x} cy={start.y} r="2.4" />}
        {sockets.has(b) && <circle cx={end.x} cy={end.y} r="2.4" />}
      </g>;
    })}
  </svg>;
}

export function RackCabinet({ data, rack, placements, units, start, descending, face, angled, turn, closed, showCords, photoFor, onSelect, leds, selectedAssetId, selectedPortId, selectedLinkId, peerAssetId, flows, animate, onFlow }: {
  data: Inventory; rack: Asset; leds: PortLeds; placements: CabinetPlacement[]; units: number[]; start: number; descending: boolean;
  face: Face; angled: boolean; turn: number; closed: boolean; showCords: boolean;
  photoFor: EquipmentPhotoLookup; onSelect: (id: number) => void;
  selectedAssetId?: number | null; selectedPortId?: number; selectedLinkId?: number; peerAssetId?: number;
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
  const mountedHere = placements.filter(p => p.face === face);
  const centers = new Map(mountedHere.map(p => [p.asset_id, topFor(p.unit!, p.height) + p.height * unitHeight / 2]));
  const portAssets = new Map(mountedHere.flatMap(p => (portsByAsset.get(p.asset_id) ?? []).map(port => [port.id, p.asset_id])));
  const cords = data.links.flatMap(link => {
    if (link.kind === 'split') return [];
    const from = portAssets.get(link.upstream_port_id), to = portAssets.get(link.downstream_port_id);
    const y = from == null ? undefined : centers.get(from), z = to == null ? undefined : centers.get(to);
    return from !== to && y !== undefined && z !== undefined ? [{ id: link.id, a: link.upstream_port_id, b: link.downstream_port_id, duplex: link.secondary_dio_port_id != null, y, z }] : [];
  });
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
              const connectedPorts = sameFace ? ports.filter(port => leds.connected.has(port.id)) : [];
              return <button type="button" key={p.asset_id} className="rack-cabinet-device"
                data-rack-device-id={p.asset_id} aria-pressed={selectedAssetId === p.asset_id}
                data-rack-peer={sameFace && peerAssetId === p.asset_id} data-opposite={!sameFace} data-half={p.height < 1} data-olt-reference={Boolean(visual?.panel && !visual.has_image)}
                style={{ top: topFor(unit, p.height), height: p.height * unitHeight }}
                title={`${p.asset.code} · ${description}${(visual?.panel || visual?.networkPanel || visual?.auxiliaryPanel) && !visual.has_image ? ' · imagem de referência' : ''}`} onClick={() => onSelect(p.asset_id)}
                aria-label={`${p.asset.code} · ${description} · U${u(unit)} · ${u(p.height)}U`}>
                {sameFace ? <EquipmentPhoto template={visual} className="rack-cabinet-photo" fitRack>
                  <SchematicChassis kind={p.asset.kind} ports={ports} selectedPortId={selectedPortId} />
                </EquipmentPhoto> : <span className="rack-cabinet-blocked" aria-hidden="true" />}
                {connectedPorts.length > 0 && <span className="rack-cabinet-led-strip" data-port-led-strip={p.asset_id}
                  aria-label="Indicadores de portas cadastradas">
                  {connectedPorts.map(port => <PortLed state={portLedState(leds, port)!} label={port.label} portId={port.id} key={port.id} />)}
                </span>}
                <span className="rack-cabinet-ear rack-cabinet-ear-left" aria-hidden="true" />
                <span className="rack-cabinet-ear rack-cabinet-ear-right" aria-hidden="true" />
                <span className="rack-cabinet-device-label">
                  <strong>{p.asset.code}</strong>
                  <small>{!sameFace ? description : [p.asset.vendor, p.asset.model].filter(Boolean).join(' ') || inventoryTitles[p.asset.kind]}</small>
                </span>
              </button>;
            })}
            {panel && showCords && cords.length > 0 && <CabinetCords panel={panel} cords={cords} height={pixels} selectedLinkId={selectedLinkId} flows={flows} animate={animate} onFlow={onFlow} />}
          </div>
          <div className="rack-cabinet-organizer rack-cabinet-rail rack-cabinet-rail-right" aria-hidden="true">
            {units.map(unit => <span key={unit}>U{u(unit)}</span>)}
          </div>
        </>}
      </div>
      <footer className="rack-cabinet-foot">
        {closed ? 'Porta fechada' : `${mountedHere.length} montados nesta face${showCords ? ` · ${cords.length} ${cords.length === 1 ? 'ligação visível' : 'ligações visíveis'}` : ''}`}
      </footer>
      <div className="rack-cabinet-plinth" aria-hidden="true"><i /><i /></div>
    </div>
  </div>;
}
