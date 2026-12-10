import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Server } from 'lucide-react';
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

export function RackElevation({ data, rack, layout, onSelect }: {
  data: Inventory; rack: Asset; layout: RackLayout; onSelect: (id: number) => void;
}) {
  const [face, setFace] = useState<Face>('front');
  const height = rack.slot_count ?? rack.capacity ?? 0;
  const start = layout.start_unit;
  const units = Array.from({ length: height }, (_, index) => start + (layout.descending ? index : height - 1 - index));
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
  return <section className="rack-netbox" aria-label="Elevação do rack NetBox">
    <div className="rack-face-picker" role="group" aria-label="Face do rack">
      <button type="button" className={face === 'front' ? 'inv-primary' : 'inv-secondary'}
        aria-pressed={face === 'front'} onClick={() => setFace('front')}>Frente</button>
      <button type="button" className={face === 'rear' ? 'inv-primary' : 'inv-secondary'}
        aria-pressed={face === 'rear'} onClick={() => setFace('rear')}>Traseira</button>
      <small>Montagem importada do NetBox</small>
    </div>
    <div className="rack-scroll">
      <div className="rack-elevation-frame" role="region" aria-label={face === 'front' ? 'Vista frontal do rack' : 'Vista traseira do rack'}>
        <div className="rack-elevation-units" aria-hidden="true">{units.map(unit => <div key={unit}>U{unit}</div>)}</div>
        <div className="rack-elevation-bays" style={{ height: units.length * unitHeight }}>
          {active.map(p => {
            const unit = p.unit!;
            const top = (layout.descending ? unit - start : start + height - unit - p.height) * unitHeight;
            const description = p.local ? 'Local' : p.face === face ? 'NetBox' : 'Ocupado pela outra face';
            return <button type="button" key={p.asset_id} className="rack-elevation-device"
              data-opposite={p.face !== face && !p.local} data-half={p.height < 1}
              style={{ top, height: p.height * unitHeight }} onClick={() => onSelect(p.asset_id)}
              aria-label={`${p.asset.code} · ${description} · U${u(unit)} · ${u(p.height)}U`}>
              <EquipmentGlyph asset={p.asset} />
              <span className="rack-elevation-device-name"><strong>{p.asset.code}</strong>
                <small>{[p.asset.vendor, p.asset.model].filter(Boolean).join(' ') || inventoryTitles[p.asset.kind]}</small></span>
              <small className="rack-elevation-device-meta">{description} · U{u(unit)} · {u(p.height)}U</small>
            </button>;
          })}
        </div>
      </div>
    </div>
    {withoutSlot.length > 0 && <div className="rack-unpositioned">
      <h3><Server size={15} /> Equipamentos sem posição em U ou 0U</h3>
      {withoutSlot.map(p => <button type="button" className="inv-secondary" key={p.asset_id} onClick={() => onSelect(p.asset_id)}>
        {p.asset.code} · {p.height === 0 ? '0U' : p.unit === null ? 'sem posição' : 'fora da numeração atual'}
      </button>)}
    </div>}
  </section>;
}
