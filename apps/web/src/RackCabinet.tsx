import { useMemo, type CSSProperties } from 'react';
import { EquipmentPhoto, type EquipmentPhotoLookup } from './EquipmentPhoto';
import { inventoryTitles, type Asset, type Inventory, type Port, type RackPlacement } from './inventory';
import './rackCabinet.css';

type CabinetPlacement = RackPlacement & { asset: Asset; local?: boolean };
type Face = 'front' | 'rear';
const u = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const unitHeight = 34;

function SchematicChassis({ kind, ports }: { kind: Asset['kind']; ports: Port[] }) {
  return <span className="rack-cabinet-chassis" data-device-kind={kind} aria-hidden="true">
    <span className="rack-cabinet-vents" />
    {ports.length > 0 && <span className="rack-cabinet-sockets">
      {ports.slice(0, 24).map(port => <i key={port.id} data-port-kind={port.kind} />)}
    </span>}
  </span>;
}

export function RackCabinet({ data, rack, placements, units, start, descending, face, angled, turn, closed, showCords, photoFor, onSelect }: {
  data: Inventory; rack: Asset; placements: CabinetPlacement[]; units: number[]; start: number; descending: boolean;
  face: Face; angled: boolean; turn: number; closed: boolean; showCords: boolean;
  photoFor: EquipmentPhotoLookup; onSelect: (id: number) => void;
}) {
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
    return from !== to && y !== undefined && z !== undefined ? [{ id: link.id, y, z }] : [];
  });
  const front = face === 'front';
  const fullCount = placements.reduce((total, placement) => total + placement.height, 0);
  const free = Math.max(0, height - fullCount);
  const faceLabel = front ? 'Vista frontal do rack' : 'Vista traseira do rack';

  return <div className="rack-cabinet-stage" data-angled={angled}
    style={{ '--cabinet-body-height': `${pixels}px` } as CSSProperties}>
    <div className="rack-cabinet" data-closed={closed} data-face={face} data-angled={angled}
      style={{ '--cabinet-turn': `${turn}deg` } as CSSProperties} role="region" aria-label={faceLabel}>
      <div className="rack-cabinet-cap" aria-hidden="true" />
      <header className="rack-cabinet-nameplate">
        <div><small>GABINETE · {front ? 'FRENTE' : 'TRASEIRA'}</small><strong>{rack.code}</strong></div>
        <span>{u(height)} U · {u(free)} U livres</span>
      </header>
      <div className="rack-cabinet-interior" style={{ height: pixels }}>
        {closed ? <div className="rack-cabinet-door" aria-label="Porta do gabinete fechada">
          <span className="rack-cabinet-door-mesh" /><span className="rack-cabinet-handle" />
        </div> : <>
          <div className="rack-cabinet-rail rack-cabinet-rail-left" aria-hidden="true">
            {units.map(unit => <span key={unit}>U{u(unit)}</span>)}
          </div>
          <div className="rack-cabinet-bays">
            <div className="rack-cabinet-empty" aria-hidden="true">
              {units.map(unit => <span key={unit} />)}
            </div>
            {placements.map(p => {
              const unit = p.unit!;
              const sameFace = p.face === face;
              const description = !sameFace ? 'Ocupado pela outra face' : p.local ? 'Local' : 'NetBox';
              const ports = portsByAsset.get(p.asset_id) ?? [];
              return <button type="button" key={p.asset_id} className="rack-cabinet-device"
                data-opposite={!sameFace} data-half={p.height < 1}
                style={{ top: topFor(unit, p.height), height: p.height * unitHeight }}
                title={`${p.asset.code} · ${description}`} onClick={() => onSelect(p.asset_id)}
                aria-label={`${p.asset.code} · ${description} · U${u(unit)} · ${u(p.height)}U`}>
                <span className="rack-cabinet-ear" aria-hidden="true" />
                {sameFace ? <EquipmentPhoto template={front ? photoFor(p.asset) : undefined} className="rack-cabinet-photo">
                  <SchematicChassis kind={p.asset.kind} ports={ports} />
                </EquipmentPhoto> : <span className="rack-cabinet-blocked" aria-hidden="true" />}
                <span className="rack-cabinet-device-label">
                  <strong>{p.asset.code}</strong>
                  <small>{!sameFace ? description : [p.asset.vendor, p.asset.model].filter(Boolean).join(' ') || inventoryTitles[p.asset.kind]}</small>
                </span>
                <span className="rack-cabinet-ear" aria-hidden="true" />
              </button>;
            })}
          </div>
          <div className="rack-cabinet-organizer" aria-hidden="true">
            {showCords && cords.length > 0 && <svg viewBox={`0 0 40 ${pixels}`} preserveAspectRatio="none">
              {cords.map(({ id, y, z }, i) => {
                const lane = 13 + (i % 7) * 3;
                const middle = (y + z) / 2;
                return <path key={id} data-cabinet-cord={id} vectorEffect="non-scaling-stroke"
                  d={`M 0 ${y} C ${lane} ${y}, ${lane} ${y}, ${lane} ${middle} C ${lane} ${z}, ${lane} ${z}, 0 ${z}`} />;
              })}
            </svg>}
          </div>
        </>}
      </div>
      <footer className="rack-cabinet-foot">
        {closed ? 'Porta fechada' : `${mountedHere.length} montados nesta face${showCords ? ` · ${cords.length} ${cords.length === 1 ? 'ligação visível' : 'ligações visíveis'}` : ''}`}
      </footer>
    </div>
  </div>;
}
