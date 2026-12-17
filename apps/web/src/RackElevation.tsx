import {cableFlows} from './rackFlowModel';
import {FlowLegend,FlowDetail} from './RackFlow';
import { useMemo, useRef, useState } from 'react';
import { DoorClosed, DoorOpen, RotateCcw, Server } from 'lucide-react';
import type { EquipmentPhotoLookup } from './EquipmentPhoto';
import type { Asset, Inventory, Port, RackLayout, RackPlacement } from './inventory';
import { RackWiring } from './RackWiring';
import { RackCabinet } from './RackCabinet';
import { PortLedLegend, type PortLeds } from './PortLed';
import { RackPortLens } from './RackPortLens';
import { rackFaceLabel, rackInspection, type RackFace } from './rackInspection';

interface Mounted extends RackPlacement {
  asset: Asset;
  local?: boolean;
}

export function RackElevation({ data, rack, layout, onSelect, photoFor, onReload, leds, onConfigureModule }: {
  data: Inventory; rack: Asset; layout?: RackLayout; leds: PortLeds; onConfigureModule?: (id: number) => void; onSelect: (id: number) => void; photoFor: EquipmentPhotoLookup; onReload: () => Promise<void>;
}) {
  const [face, setFace] = useState<RackFace>('front');
  const [mode, setMode] = useState<'3d' | '2d' | 'wiring'>('3d');
  const [turn, setTurn] = useState(-16);
  const [closed, setClosed] = useState(false);
  const [showCords, setShowCords] = useState(true);
  const [animate,setAnimate]=useState(true);
  const [flowLinkId,setFlowLinkId]=useState<number|null>(null);
  const flows=useMemo(()=>cableFlows(data,leds),[data,leds]);
  const selectedFlow=flowLinkId!==null?flows.get(flowLinkId):undefined;
  const [lensId, setLensId] = useState<number | null>(null);
  const [portId, setPortId] = useState<number | null>(null);
  const [linkId, setLinkId] = useState<number | null>(null);
  const elevation = useRef<HTMLElement>(null);
  const height = rack.slot_count ?? rack.capacity ?? 24;
  const start = layout?.start_unit ?? 1;
  const descending = layout?.descending ?? false;
  const units = Array.from({ length: height }, (_, index) => start + (descending ? index : height - 1 - index));
  const mounted = useMemo(() => {
    const assets = new Map(data.assets.map(asset => [asset.id, asset]));
    const imported = (data.rack_placements ?? []).filter(p => p.rack_id === rack.id).flatMap((p): Mounted[] => {
      const asset = assets.get(p.asset_id);
      return asset?.site_id === rack.site_id ? [{ ...p, asset }] : [];
    });
    const importedIds = new Set(imported.map(p => p.asset_id));
    const manual = data.assets.filter(a => a.mount_id === rack.id && a.slot != null && !importedIds.has(a.id))
      .map((asset): Mounted => ({ asset, asset_id: asset.id, rack_id: rack.id, unit: asset.slot,
        height: asset.rack_height_u ?? 1, face: 'front', full_depth: true, local: true }));
    return [...imported, ...manual];
  }, [data, rack.id, rack.site_id]);

  const positioned = useMemo(() => mounted.filter(p => p.unit !== null && p.height > 0 &&
    p.unit >= start && p.unit + p.height <= start + height), [mounted, start, height]);
  const active = positioned.filter(p => p.face === face || p.full_depth);
  const positionedIds = new Set(positioned.map(p => p.asset_id));
  const withoutSlot = mounted.filter(p => !positionedIds.has(p.asset_id));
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
    setPortId(row.id);
    setLinkId(matches.length === 1 ? matches[0].id : null);
  }
  function followPeer(peer: Port, next: RackFace) {
    setFace(next); setClosed(false); setShowCords(true);
    onSelect(peer.asset_id); setLensId(peer.asset_id); setPortId(peer.id);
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
    {mode === 'wiring' ? <RackWiring flows={flows} animate={animate} onFlow={setFlowLinkId} leds={leds} onConfigureModule={onConfigureModule} key={face} data={data} front={face === 'front'} photoFor={photoFor} onReload={onReload}
      devices={active.filter(p => p.face === face).sort((a, b) => descending ? a.unit! - b.unit! : b.unit! - a.unit!)} /> :
      <>
        <div className="rack-cabinet-controls">
          <button type="button" className="inv-secondary" onClick={() => setClosed(value => !value)}>
            {closed ? <DoorOpen size={15} /> : <DoorClosed size={15} />} {closed ? 'Abrir porta do rack' : 'Fechar porta do rack'}
          </button>
          <label><input type="checkbox" checked={showCords} onChange={e => setShowCords(e.target.checked)} /> Mostrar ligações</label>
        </div>
        {!closed && inspected && inspected.face === face && <RackPortLens asset={inspected.asset} face={face}
          ports={ports} selected={port} selectedLink={activeLink?.id ?? null} links={links} leds={leds} animate={animate}
          onPort={choosePort} onLink={id => { setLinkId(current => current === id ? null : id); setShowCords(true); }}
          onPeer={followPeer} onClose={closeLens} onConfigureModule={onConfigureModule} />}
        {!closed && inspected && inspected.face && inspected.face !== face && <p className="rack-lens-opposite inv-muted">
          {inspected.asset.code} ocupa U nesta face por profundidade total. Portas na face de montagem.
          <button type="button" className="inv-secondary" onClick={() => setFace(inspected.face!)}>Abrir {rackFaceLabel(inspected.face).toLocaleLowerCase('pt-BR')} para inspecionar</button>
        </p>}
        <RackCabinet flows={flows} animate={animate} onFlow={setFlowLinkId} leds={leds} data={data} rack={rack} placements={active} units={units} start={start} descending={descending}
          face={face} angled={mode === '3d'} turn={turn} closed={closed} showCords={showCords} photoFor={photoFor} onSelect={openLens} selectedAssetId={lensId}
          selectedPortId={port?.id} selectedLinkId={activeLink?.id} peerAssetId={peerId} />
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
