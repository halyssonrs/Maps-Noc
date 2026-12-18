import { Server } from 'lucide-react';
import { inventoryTitles, type Asset, type RackLayout } from './inventory';
import { inRack, occupiedRackUnits, rackDimensions, type Mounted } from './rackMounts';
import './popRackOverview.css';

export function PopRackOverview({ racks, layouts, mounts, selected, onOpen }: {
  racks: Asset[]; layouts?: RackLayout[]; mounts: Map<number, Mounted[]>; selected?: number;
  onOpen: (id: number) => void;
}) {
  const layoutByRack = new Map(layouts?.map(layout => [layout.rack_id, layout]));
  return <section className="pop-rack-overview" aria-label="Visão geral dos racks">
    <header><h2>Visão geral dos racks</h2><p>{racks.length} {racks.length === 1 ? 'rack' : 'racks'} no POP · ocupação registrada nas duas faces</p></header>
    <ul>
      {racks.map(rack => {
        const layout = layoutByRack.get(rack.id);
        const { height, start, descending } = rackDimensions(rack, layout);
        const knownHeight = (rack.slot_count ?? rack.capacity ?? 0) > 0;
        const rows = mounts.get(rack.id) ?? [];
        const positioned = rows.filter(p => inRack(p, height, start));
        const front = positioned.filter(p => p.face === 'front').sort((a, b) => descending ? a.unit! - b.unit! : b.unit! - a.unit!);
        const devices = Array.from(new Map([...front, ...positioned, ...rows].map(p => [p.asset.id, p.asset])).values());
        const occupied = occupiedRackUnits(rows, height, start);
        const name = rack.name && rack.name !== rack.code ? rack.name + ' · ' + rack.code : rack.code;
        return <li key={rack.id}><button type="button" className="pop-rack-tile" aria-current={selected === rack.id ? 'true' : undefined}
            aria-label={`Abrir rack ${name}`} onClick={() => onOpen(rack.id)}>
          <span className="pop-rack-mini" aria-hidden="true">
            {knownHeight && front.map(p => <i key={p.asset.id} data-kind={p.asset.kind} style={{
              top: `${100 * (descending ? p.unit! - start : start + height - p.unit! - p.height) / height}%`,
              height: `${100 * p.height / height}%`,
            }} />)}
          </span>
          <span className="pop-rack-tile-info"><strong><Server size={15} aria-hidden="true" />{name}</strong>
            <span>{knownHeight ? `${occupied.toLocaleString('pt-BR')} / ${height} U ocupadas` : 'Altura não informada'}</span>
            <span>{layout ? 'NetBox' : 'Local'} · {devices.length} {devices.length === 1 ? 'equipamento' : 'equipamentos'}</span>
            {!devices.length ? <span>Sem equipamentos montados</span> : devices.slice(0, 3).map(device =>
              <span className="pop-rack-tile-device" key={device.id}>{device.code} · {device.model || inventoryTitles[device.kind]}</span>)}
            {devices.length > 3 && <span>+{devices.length - 3} no rack</span>}
          </span>
        </button></li>;
      })}
    </ul>
  </section>;
}
