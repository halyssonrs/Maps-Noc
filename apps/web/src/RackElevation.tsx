import {cableFlows} from './rackFlowModel';
import {FlowLegend,FlowDetail} from './RackFlow';
import { useMemo, useRef, useState } from 'react';
import { DoorClosed, DoorOpen, RotateCcw, Server } from 'lucide-react';
import type { RackEndpointPosition } from './RackCableEnds';
import type { EquipmentPhotoLookup } from './EquipmentPhoto';
import type { Asset, Inventory, Port, RackLayout } from './inventory';
import { RackWiring } from './RackWiring';
import { RackCabinet } from './RackCabinet';
import { PortLedLegend, type PortLeds } from './PortLed';
import { RackPortLens } from './RackPortLens';
import { isOpticalDio } from './dioTopology';
import { rackFaceLabel, rackInspection, type RackFace } from './rackInspection';

import { inRack, rackDimensions, type Mounted } from './rackMounts';

export type RackFocus = { rackId: number; assetId: number; portId: number; linkId: number; face: RackFace };

export function RackElevation({ data, rack, layout, onSelect, photoFor, onReload, leds, onConfigureModule, mounts, racks, initialFocus, onOpenRack, onDioPorts, onTracePort }: {
  onTracePort?: (portId: number) => void;
  onDioPorts: (id: number) => void;
  mounts: Map<number, Mounted[]>; racks: Asset[]; initialFocus?: RackFocus; onOpenRack: (target: RackFocus) => void;
  data: Inventory; rack: Asset; layout?: RackLayout; leds: PortLeds; onConfigureModule?: (id: number) => void; onSelect: (id: number) => void; photoFor: EquipmentPhotoLookup; onReload: () => Promise<void>;
}) {
  const [face, setFace] = useState<RackFace>(initialFocus?.face ?? 'front');
  const [mode, setMode] = useState<'3d' | '2d' | 'wiring'>('3d');
  const [turn, setTurn] = useState(-16);
  const [closed, setClosed] = useState(false);
  const [showCords, setShowCords] = useState(true);
  const [animate,setAnimate]=useState(true);
  const [flowLinkId,setFlowLinkId]=useState<number|null>(null);
  const flows=useMemo(()=>cableFlows(data,leds),[data,leds]);
  const selectedFlow=flowLinkId!==null?flows.get(flowLinkId):undefined;
  const [lensId, setLensId] = useState<number | null>(initialFocus?.assetId ?? null);
  const [portId, setPortId] = useState<number | null>(initialFocus?.portId ?? null);
  const [linkId, setLinkId] = useState<number | null>(initialFocus?.linkId ?? null);
  const elevation = useRef<HTMLElement>(null);
  const { height, start, descending } = rackDimensions(rack, layout);
  const units = Array.from({ length: height }, (_, index) => start + (descending ? index : height - 1 - index));
  const mounted = mounts.get(rack.id);
  const positioned = useMemo(() => (mounted ?? []).filter(p => inRack(p, height, start)), [mounted, height, start]);
  const otherRackByAsset = useMemo(() => {
    const layouts = new Map(data.rack_layouts?.map(row => [row.rack_id, row]));
    const found = new Map<number, { rack: Asset; face: RackFace } | null>();
    for (const other of racks) {
      if (other.id === rack.id || other.site_id !== rack.site_id) continue;
      const dims = rackDimensions(other, layouts.get(other.id));
      for (const p of mounts.get(other.id) ?? []) {
        if (!p.face || !inRack(p, dims.height, dims.start)) continue;
        found.set(p.asset_id, found.has(p.asset_id) ? null : { rack: other, face: p.face });
      }
    }
    for (const p of positioned) found.delete(p.asset_id);
    return found;
  }, [data.rack_layouts, mounts, rack.id, rack.site_id, racks, positioned]);
  const positions = useMemo(() => {
    const result = new Map<number, RackEndpointPosition | null>();
    for (const cabinet of racks) {
      for (const p of mounts.get(cabinet.id) ?? []) {
        result.set(p.asset_id, result.has(p.asset_id) ? null : { rack: cabinet, unit: p.unit, face: p.face });
      }
    }
    return result;
  }, [racks, mounts]);
  const placement = (id: number) => positions.get(id);
  const active = positioned.filter(p => p.face === face || p.full_depth);
  const positionedIds = new Set(positioned.map(p => p.asset_id));
  const withoutSlot = (mounted ?? []).filter(p => !positionedIds.has(p.asset_id));
  const inspection = useMemo(() => rackInspection(data, positioned), [data, positioned]);
  const inspected = active.find(row => row.asset_id === lensId);
  const ports = inspected?.face === face ? inspection.byAsset.get(inspected.asset_id) ?? [] : [];
  const port = ports.find(row => row.id === portId);
  const links = port ? inspection.linksFor(port.id) : [];
  const activeLink = links.find(row => row.id === linkId);
  const peerId = activeLink?.face === face ? activeLink.peer?.asset_id : undefined;
  const changeFace = (next: RackFace) => {
    if (next === face) { setClosed(false); return; }
    setFace(next); setClosed(false); setLensId(null); setPortId(null); setLinkId(null);
  };
  function openLens(id: number) {
    onSelect(id); setLensId(id); setPortId(null); setLinkId(null);
  }
  function choosePort(row: Port) {
    const matches = inspection.linksFor(row.id);
    setPortId(row.id); setShowCords(true);
    setLinkId(matches.length === 1 ? matches[0].id : null);
  }
  function followPeer(peer: Port, next: RackFace, linkId: number) {
    setFace(next); setClosed(false); setShowCords(true);
    onSelect(peer.asset_id); setLensId(peer.asset_id); setPortId(peer.id); setLinkId(linkId);
  }
  function closeLens() {
    setLensId(null); setPortId(null); setLinkId(null);
    elevation.current?.querySelector<HTMLButtonElement>(`[data-rack-device-id="${lensId}"]`)?.focus();
  }
  return <section ref={elevation} className="rack-netbox" aria-label={layout ? 'Elevação do rack NetBox' : 'Elevação do rack local'}>
    <div className="rack-face-picker" role="group" aria-label="Modo de visualização">
      <button type="button" className={mode === '3d' ? 'inv-primary' : 'inv-secondary'}
        aria-pressed={mode === '3d'} onClick={() => setMode('3d')}>Rack 3D</button>
      <button type="button" className={mode === '2d' ? 'inv-primary' : 'inv-secondary'}
        aria-pressed={mode === '2d'} onClick={() => setMode('2d')}>Elevação 2D</button>
      <button type="button" className={mode === 'wiring' ? 'inv-primary' : 'inv-secondary'}
        aria-pressed={mode === 'wiring'} onClick={() => setMode('wiring')}>Cabeamento</button>
      <small>{layout ? 'Montagem importada do NetBox' : 'Montagem cadastrada no Maps NOC'}</small>
    </div>
    <div className="rack-face-picker" role="group" aria-label="Face do rack">
      <button type="button" className={face === 'front' ? 'inv-primary' : 'inv-secondary'}
        aria-pressed={face === 'front'} onClick={() => changeFace('front')}>Frente</button>
      <button type="button" className={face === 'rear' ? 'inv-primary' : 'inv-secondary'}
        aria-pressed={face === 'rear'} onClick={() => changeFace('rear')}>Traseira</button>

      <small>{active.filter(p => p.face === face).length} com face de montagem registrada · {active.filter(p => p.face && p.face !== face).length} da face oposta{active.some(p => !p.face) ? ' · há montagem sem face informada' : ''}</small>
    </div>
    {mode === '3d' && <div className="rack-rotation">
      <label>Girar rack <input type="range" min="-38" max="38" step="1" value={turn}
        onChange={event => setTurn(Number(event.currentTarget.value))} /></label>
      <button type="button" className="inv-secondary" onClick={() => setTurn(-16)}>
        <RotateCcw size={14} aria-hidden="true" /> Restaurar ângulo
      </button>
    </div>}
    <PortLedLegend mode={leds.mode} />
    <FlowLegend enabled={animate} onChange={setAnimate}/>
    {selectedFlow&&<FlowDetail flow={selectedFlow} onClose={()=>setFlowLinkId(null)}/>}
    {mode === 'wiring' ? <RackWiring onTracePort={onTracePort} placement={placement} onDioPorts={onDioPorts} flows={flows} animate={animate} onFlow={setFlowLinkId} leds={leds} onConfigureModule={onConfigureModule} key={face} data={data} front={face === 'front'} photoFor={photoFor} onReload={onReload}
      devices={active.filter(p => p.face === face).sort((a, b) => descending ? a.unit! - b.unit! : b.unit! - a.unit!)} /> :
      <>
        <div className="rack-cabinet-controls">
          <button type="button" className="inv-secondary" onClick={() => setClosed(value => !value)}>
            {closed ? <DoorOpen size={15} /> : <DoorClosed size={15} />} {closed ? 'Abrir porta do rack' : 'Fechar porta do rack'}
          </button>
          <label><input type="checkbox" checked={showCords} onChange={e => setShowCords(e.target.checked)} /> Mostrar ligações</label>
        </div>
        {!closed && inspected && inspected.face === face && <RackPortLens asset={inspected.asset} face={face}
          visual={face === 'front' ? photoFor(inspected.asset) : undefined}
          placement={placement} rackForPeer={id => otherRackByAsset.get(id)} onOtherRack={onOpenRack}
          ports={ports} selected={port} selectedLink={activeLink?.id ?? null} links={links} leds={leds} animate={animate}
          onPort={choosePort} onLink={id => { setLinkId(current => current === id ? null : id); setShowCords(true); }}
          onPeer={followPeer} onClose={closeLens} onConfigureModule={onConfigureModule}
          onTracePort={onTracePort}
          onDioPorts={isOpticalDio(inspected.asset, ports) ? () => onDioPorts(inspected.asset_id) : undefined} />}
        {!closed && inspected && inspected.face && inspected.face !== face && <p className="rack-lens-opposite inv-muted">
          {inspected.asset.code} ocupa U nesta face por profundidade total. Portas na face de montagem.
          <button type="button" className="inv-secondary" onClick={() => setFace(inspected.face!)}>Abrir {rackFaceLabel(inspected.face).toLocaleLowerCase('pt-BR')} para inspecionar</button>
        </p>}
        <RackCabinet flows={flows} animate={animate} onFlow={setFlowLinkId} leds={leds} data={data} rack={rack} placements={active} units={units} start={start} descending={descending}
          face={face} angled={mode === '3d'} turn={turn} closed={closed} showCords={showCords} photoFor={photoFor} onSelect={openLens} selectedAssetId={lensId}
          selectedPortId={port?.id} selectedLinkId={activeLink?.id} peerAssetId={peerId}
          focusedPorts={port ? activeLink?.endpointIds ?? [port.id] : undefined} />
        <p className="inv-muted rack-schematic-note">Clique em um equipamento da face de montagem para inspecionar portas e cordões. Elevação proporcional ao padrão 19″ (1U = 44,45 mm). Profundidade e trajeto são ilustrativos. Em painéis calibrados, os cordões terminam nos encaixes da foto e os módulos cadastrados são ilustrados. Nos demais, as pontas seguem as portas rotuladas do esquema. Se a vista não comportar todas as pontas, abra Cabeamento para ver o trajeto completo.</p>
      </>}
    {withoutSlot.length > 0 && <div className="rack-unpositioned">
      <h3><Server size={15} /> Equipamentos sem posição em U ou 0U</h3>
      {withoutSlot.map(p => <button type="button" className="inv-secondary" key={p.asset_id} onClick={() => onSelect(p.asset_id)}>
        {p.asset.code} · {p.height === 0 ? '0U' : p.unit === null ? 'sem posição' : 'fora da numeração atual'}
      </button>)}
    </div>}
  </section>;
}
