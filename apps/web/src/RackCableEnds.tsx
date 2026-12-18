import type { Asset, Port } from './inventory';
import { rackFaceLabel, type RackFace } from './rackInspection';

export type RackEndpointPosition = { rack: Asset; unit: number | null; face: RackFace | null };
export type RackCableEnd = { port?: Port; device?: Asset };
export type RackCableEndsData = {
  first: RackCableEnd; last: RackCableEnd; duplex?: { active: RackCableEnd; tx: RackCableEnd; rx: RackCableEnd };
};

export function RackCableEnds({ ends, placement }: { ends: RackCableEndsData; placement: (id: number) => RackEndpointPosition | null | undefined }) {
  function endpoint({ port, device }: RackCableEnd) {
    const pos = device && placement(device.id);
    return <span><strong>{device?.code ?? 'Equipamento não identificado'} · {port?.label ?? 'porta não identificada'}</strong>
      <small>{pos ? [pos.rack.code, pos.unit == null ? 'U não informada' : `U${pos.unit.toLocaleString('pt-BR')}`, pos.face && rackFaceLabel(pos.face)].filter(Boolean).join(' · ')
        : 'Posição no rack não documentada'}</small></span>;
  }
  const duplex = ends.duplex;
  return <div className="rack-cable-ends" role="group" aria-label="Pontas do cordão">
    {duplex ? <><div><b>TX</b>{endpoint(duplex.active)}<span aria-hidden="true">→</span>{endpoint(duplex.tx)}</div>
      <div><b>RX</b>{endpoint(duplex.active)}<span aria-hidden="true">←</span>{endpoint(duplex.rx)}</div></>
      : <div><b>Pontas</b>{endpoint(ends.first)}<span aria-hidden="true">↔</span>{endpoint(ends.last)}</div>}
  </div>;
}
