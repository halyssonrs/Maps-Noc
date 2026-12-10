import { RackWiring } from './RackWiring';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Box, RotateCcw, Server } from 'lucide-react';
import { EquipmentPhoto, type EquipmentPhotoLookup } from './EquipmentPhoto';
import { isHardwareKind, hardwareSprite, paintHardwareSprite } from './hardwareMapSymbols';
import { isOpticalMarkerKind, markerHousingColor, paintOpticalMarker } from './assetMapSymbols';
import { inventoryTitles, type Asset, type Inventory, type RackLayout, type RackPlacement } from './inventory';

type Face = 'front' | 'rear';
const u = (number: number) => number.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const unitHeight = 34;

export function EquipmentGlyph({ asset }: { asset: Asset }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const supported = isHardwareKind(asset.kind) || isOpticalMarkerKind(asset.kind);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 80, 80);
    ctx.save();
    ctx.scale(2, 2);
    if (isHardwareKind(asset.kind)) {
      paintHardwareSprite(ctx, hardwareSprite(asset.kind, asset.marker_color,
        [asset.vendor, asset.model].filter(Boolean).join(' '), asset.marker_style));
    } else if (isOpticalMarkerKind(asset.kind)) {
      paintOpticalMarker(ctx, asset.kind, markerHousingColor(asset.kind, asset.marker_color));
    }
    ctx.restore();
  }, [asset.kind, asset.vendor, asset.model, asset.marker_color, asset.marker_style]);
  return supported ? <canvas ref={canvas} width={80} height={80} className="rack-asset-glyph" aria-hidden="true" /> :
    <Box className="rack-asset-glyph" size={22} aria-hidden="true" />;
}

interface Mounted extends RackPlacement {
  asset: Asset;
  local?: boolean;
}

export function RackElevation({ data, rack, layout, onSelect, photoFor, onReload }: {
  data: Inventory; rack: Asset; layout?: RackLayout; onSelect: (id: number) => void; photoFor: EquipmentPhotoLookup; onReload: () => Promise<void>;
}) {
  const [face, setFace] = useState<Face>('front');
  const [mode, setMode] = useState<'3d' | '2d' | 'wiring'>('3d');
  const [turn, setTurn] = useState(-24);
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
        height: 1, face: 'front', full_depth: true, local: true }));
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
        aria-pressed={face === 'front'} onClick={() => setFace('front')}>Frente</button>
      <button type="button" className={face === 'rear' ? 'inv-primary' : 'inv-secondary'}
        aria-pressed={face === 'rear'} onClick={() => setFace('rear')}>Traseira</button>

    </div>
    {mode === '3d' && <div className="rack-rotation">
      <label>Girar rack <input type="range" min="-38" max="38" step="1" value={turn}
        onChange={event => setTurn(Number(event.currentTarget.value))} /></label>
      <button type="button" className="inv-secondary" onClick={() => setTurn(-24)}>
        <RotateCcw size={14} aria-hidden="true" /> Restaurar ângulo
      </button>
    </div>}
    {mode === 'wiring' ? <RackWiring key={face} data={data} front={face === 'front'} photoFor={photoFor} onReload={onReload}
      devices={active.filter(p => p.face === face).sort((a, b) => descending ? a.unit! - b.unit! : b.unit! - a.unit!)} /> :
    <div className={mode === '3d' ? 'rack-scroll rack-perspective' : 'rack-scroll'}>
      <div className="rack-elevation-frame" style={mode === '3d' ? { '--rack-angle': `${turn}deg` } as CSSProperties : undefined} role="region" aria-label={face === 'front' ? 'Vista frontal do rack' : 'Vista traseira do rack'}>
        <div className="rack-elevation-units" aria-hidden="true">{units.map(unit => <div key={unit}>U{unit}</div>)}</div>
        <div className="rack-elevation-bays" style={{ height: units.length * unitHeight }}>
          {active.map(p => {
            const unit = p.unit!;
            const top = (descending ? unit - start : start + height - unit - p.height) * unitHeight;
            const description = p.face !== face ? 'Ocupado pela outra face' : p.local ? 'Local' : 'NetBox';
            return <button type="button" key={p.asset_id} className="rack-elevation-device"
              data-opposite={p.face !== face} data-half={p.height < 1}
              style={{ top, height: p.height * unitHeight }} onClick={() => onSelect(p.asset_id)}
              aria-label={`${p.asset.code} · ${description} · U${u(unit)} · ${u(p.height)}U`}>
              <EquipmentPhoto template={face === 'front' && p.face === 'front' ? photoFor(p.asset) : undefined}
                className="rack-equipment-photo"><EquipmentGlyph asset={p.asset} /></EquipmentPhoto>
              <span className="rack-elevation-device-name"><strong>{p.asset.code}</strong>
                <small>{[p.asset.vendor, p.asset.model].filter(Boolean).join(' ') || inventoryTitles[p.asset.kind]}</small></span>
              <small className="rack-elevation-device-meta">{description} · U{u(unit)} · {u(p.height)}U</small>
            </button>;
          })}
        </div>
      </div>
    </div>
    }
    {mode === '3d' && <p className="inv-muted rack-schematic-note">Profundidade ilustrativa. As posições em U seguem o cadastro.</p>}
    {withoutSlot.length > 0 && <div className="rack-unpositioned">
      <h3><Server size={15} /> Equipamentos sem posição em U ou 0U</h3>
      {withoutSlot.map(p => <button type="button" className="inv-secondary" key={p.asset_id} onClick={() => onSelect(p.asset_id)}>
        {p.asset.code} · {p.height === 0 ? '0U' : p.unit === null ? 'sem posição' : 'fora da numeração atual'}
      </button>)}
    </div>}
  </section>;
}
