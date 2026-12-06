import { useState } from 'react';
import { fiberColor } from './OpticalConnectionEditor';
import { formatDistance, routeLength } from './geography';
import { constructionNames, type Asset, type CableRecord, type Inventory, type Port } from './inventory';

export function EquipmentSheet({ data, record, onOpenPort }: {
  data: Inventory;
  record: Asset;
  onOpenPort: (port: Port) => void;
}) {
  const [open, setOpen] = useState(false);
  const template = data.equipment_templates.find(({ id }) => id === record.template_id);
  if (record.kind === 'pole') return null;

  const ports = open ? data.ports.filter(({ asset_id }) => asset_id === record.id) : [];
  const portIds = new Set(ports.map(({ id }) => id));
  const connected = new Set<number>();
  const internal = new Set<number>();
  if (open) {
    for (const link of data.links) {
      const a = portIds.has(link.upstream_port_id);
      const b = portIds.has(link.downstream_port_id);
      if (a && b) {
        internal.add(link.upstream_port_id);
        internal.add(link.downstream_port_id);
      } else if (a || b) {
        connected.add(a ? link.upstream_port_id : link.downstream_port_id);
      }
    }
  }
  const served = new Set(open ? data.services.filter(({ active, ont_port_id }) => active && portIds.has(ont_port_id))
    .map(({ ont_port_id }) => ont_port_id) : []);
  return <details className="technical-sheet" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Ficha de equipamento</summary>
    {open && <>
      {template && <p>{template.name}</p>}
      {(record.vendor || record.model) && <p>{[record.vendor, record.model].filter(Boolean).join(' · ')}</p>}
      {record.ip_address && <p>IP de gerenciamento {record.ip_address}</p>}
      {record.serial_number && <p>Nº de série {record.serial_number}</p>}
      <ul className="technical-rows" aria-label="Portas do equipamento">
        {ports.map((port) => <li key={port.id}><span>{port.label} <small>{port.kind === 'pon' ? 'PON' : port.direction === 'in' ? 'Entrada' : port.direction === 'out' ? 'Saída' : 'Óptica'}</small></span>
          <span className={connected.has(port.id) || served.has(port.id) ? 'tech-in-use' : ''}>
            {served.has(port.id) ? 'Serviço ativo' : connected.has(port.id) ? 'Conectada' : internal.has(port.id) ? 'Passagem interna' : 'Livre'}
          </span>
          <button className="plain-button" type="button" onClick={() => onOpenPort(port)}>Detalhes</button></li>)}
      </ul>
      {!ports.length && <p className="inv-muted">Sem portas cadastradas.</p>}
    </>}
  </details>;
}

export function CableSheet({ data, record }: { data: Inventory; record: CableRecord }) {
  const [open, setOpen] = useState(false);
  const template = data.cable_templates.find(({ id }) => id === record.template_id);
  const length = record.route_m ?? routeLength(record.geometry.coordinates);
  const reserve = record.reserve_m ?? 0;
  const fibers = open ? data.fibers.filter(({ cable_id }) => cable_id === record.id) : [];
  const occupied = new Set(open ? data.links.map(({ fiber_id }) => fiber_id) : []);
  const tubes = new Map<number, typeof fibers>();
  for (const fiber of fibers) {
    const tube = template?.fibers_per_tube ? Math.floor((fiber.strand - 1) / template.fibers_per_tube) + 1 : 0;
    const strands = tubes.get(tube) ?? [];
    strands.push(fiber);
    tubes.set(tube, strands);
  }
  return <details className="technical-sheet" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Ficha de cabo</summary>
    {open && <>
      {template && <p>{template.name} · {constructionNames[template.construction]}</p>}
      <p>{fibers.length} FO · {fibers.filter(({ id }) => occupied.has(id)).length} em uso</p>
      <p>Traçado {formatDistance(length)} · reserva {formatDistance(reserve)}</p>
      <p><strong>Total {formatDistance(length + reserve)}</strong></p>
      {[...tubes.entries()].map(([tube, strands]) => <section key={tube}>
        <h4>{tube > 0 ? `Tubo ${tube}` : 'Fibras do cabo'}</h4>
        <ul className="technical-rows">
          {strands.map(({ id, strand }) => <li key={id}><span><span className="fiber-dot" style={{ backgroundColor: fiberColor(strand) }} />Fibra {strand}</span>
            <span className={occupied.has(id) ? 'tech-in-use' : ''}>{occupied.has(id) ? 'Em uso' : 'Livre'}</span></li>)}
        </ul>
      </section>)}
    </>}
  </details>;
}
