import { useMemo, useState } from 'react';
import { DoorClosed, DoorOpen, RotateCcw, Server } from 'lucide-react';
import type { EquipmentPhotoLookup } from './EquipmentPhoto';
import type { Asset, Inventory, RackLayout, RackPlacement } from './inventory';
import { RackWiring } from './RackWiring';
import { RackCabinet } from './RackCabinet';
import { PortLedLegend, type PortLeds } from './PortLed';

type Face = 'front' | 'rear';

interface Mounted extends RackPlacement {
  asset: Asset;
  local?: boolean;
}

export function RackElevation({ data, rack, layout, onSelect, photoFor, onReload, leds, onConfigureModule }: {
  data: Inventory; rack: Asset; layout?: RackLayout; leds: PortLeds; onConfigureModule?: (id: number) => void; onSelect: (id: number) => void; photoFor: EquipmentPhotoLookup; onReload: () => Promise<void>;
}) {
  const [face, setFace] = useState<Face>('front');
  const [mode, setMode] = useState<'3d' | '2d' | 'wiring'>('3d');
  const [turn, setTurn] = useState(-16);
  const [closed, setClosed] = useState(false);
  const [showCords, setShowCords] = useState(true);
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

  const fits = (p: Mounted) => p.unit !== null && p.unit >= start && p.unit + p.height <= start + height;
  const active = mounted.filter(p => fits(p) && (p.face === face || p.full_depth));
  const withoutSlot = mounted.filter(p => !fits(p));
  return <section className="rack-netbox" aria-label={layout ? 'Elevação do rack NetBox' : 'Elevação do rack local'}>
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
        aria-pressed={face === 'front'} onClick={() => { setFace('front'); setClosed(false); }}>Frente</button>
      <button type="button" className={face === 'rear' ? 'inv-primary' : 'inv-secondary'}
        aria-pressed={face === 'rear'} onClick={() => { setFace('rear'); setClosed(false); }}>Traseira</button>

    </div>
    {mode === '3d' && <div className="rack-rotation">
      <label>Girar rack <input type="range" min="-38" max="38" step="1" value={turn}
        onChange={event => setTurn(Number(event.currentTarget.value))} /></label>
      <button type="button" className="inv-secondary" onClick={() => setTurn(-16)}>
        <RotateCcw size={14} aria-hidden="true" /> Restaurar ângulo
      </button>
    </div>}
    <PortLedLegend mode={leds.mode} />
    {mode === 'wiring' ? <RackWiring leds={leds} onConfigureModule={onConfigureModule} key={face} data={data} front={face === 'front'} photoFor={photoFor} onReload={onReload}
      devices={active.filter(p => p.face === face).sort((a, b) => descending ? a.unit! - b.unit! : b.unit! - a.unit!)} /> :
      <>
        <div className="rack-cabinet-controls">
          <button type="button" className="inv-secondary" onClick={() => setClosed(value => !value)}>
            {closed ? <DoorOpen size={15} /> : <DoorClosed size={15} />} {closed ? 'Abrir porta do rack' : 'Fechar porta do rack'}
          </button>
          <label><input type="checkbox" checked={showCords} onChange={e => setShowCords(e.target.checked)} /> Mostrar ligações</label>
        </div>
        <RackCabinet leds={leds} data={data} rack={rack} placements={active} units={units} start={start} descending={descending}
          face={face} angled={mode === '3d'} turn={turn} closed={closed} showCords={showCords} photoFor={photoFor} onSelect={onSelect} />
        <p className="inv-muted rack-schematic-note">Elevação proporcional ao padrão 19″ (1U = 44,45 mm). Profundidade e trajeto são ilustrativos; os painéis de referência não representam os módulos instalados. A faixa de LEDs indica as portas cadastradas; não presume posições físicas na fotografia.</p>
      </>}
    {withoutSlot.length > 0 && <div className="rack-unpositioned">
      <h3><Server size={15} /> Equipamentos sem posição em U ou 0U</h3>
      {withoutSlot.map(p => <button type="button" className="inv-secondary" key={p.asset_id} onClick={() => onSelect(p.asset_id)}>
        {p.asset.code} · {p.height === 0 ? '0U' : p.unit === null ? 'sem posição' : 'fora da numeração atual'}
      </button>)}
    </div>}
  </section>;
}
