import { useState } from 'react';
import { CableInterior } from './CableInterior';
import { colorStandards, fiberLabel, fiberStatus, fiberStatuses } from './cableLayout';
import { formatDistance, routeLength } from './geography';
import { constructionNames, requestInventory, type Asset, type CableRecord, type FiberState, type Inventory, type Port } from './inventory';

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

export function CableSheet({ data, record, onSaved }: { data: Inventory; record: CableRecord; onSaved: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const template = data.cable_templates.find(({ id }) => id === record.template_id);
  const length = record.route_m ?? routeLength(record.geometry.coordinates);
  const reserve = record.reserve_m ?? 0;
  const fibers = open ? data.fibers.filter(({ cable_id }) => cable_id === record.id) : [];
  const occupied = new Set(open ? data.links.map(({ fiber_id }) => fiber_id) : []);
  const endpoint = (end: 'origin' | 'destination') =>
    (record[`${end}_site_id`] ? data.sites.find(row => row.id === record[`${end}_site_id`]) :
      data.assets.find(row => row.id === record[`${end}_asset_id`]))?.code ?? 'Sem terminação';
  const lengthForBudget = record.measured_m ?? length;
  async function updateState(fiberId: number, state: FiberState) {
    setError('');
    setSaving(true);
    try {
      await requestInventory(`/fibers/${fiberId}/state`, { method: 'PATCH', body: JSON.stringify({ inventory_state: state }) });
      await onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha ao atualizar o estado da fibra.');
    } finally {
      setSaving(false);
    }
  }
  return <details className="technical-sheet" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Ficha de cabo</summary>
    {open && <>
      <p>{[record.vendor ?? template?.vendor, record.model ?? template?.model, template?.name,
        record.construction ? constructionNames[record.construction] : template ? constructionNames[template.construction] : null].filter(Boolean).join(' · ')}</p>
      <p>Origem {endpoint('origin')} · Destino {endpoint('destination')}</p>
      <p>{record.tube_count ?? (template?.fibers_per_tube ? Math.ceil(fibers.length / template.fibers_per_tube) : '—')} tubos</p>
      {template && <p>{[colorStandards[template.color_standard ?? 'legacy'], template.fiber_type].filter(Boolean).join(' · ')}</p>}
      {Object.entries(template?.attenuation_db_km ?? {}).map(([nm, db]) => <p key={nm}>{nm} nm · {db} dB/km</p>)}
      {record.measured_m != null && <p>Metragem medida {formatDistance(record.measured_m)}</p>}
      <p>{fibers.length} FO · {fibers.filter(({ id }) => occupied.has(id)).length} em uso</p>
      <p>Traçado {formatDistance(length)} · reserva {formatDistance(reserve)}</p>
      <p><strong>Total {formatDistance(lengthForBudget + reserve)}</strong></p>
      {error && <p className="inv-error" role="alert">{error}</p>}
      <CableInterior cable={record} template={template} fibers={fibers} actions={fiber => {
        const status = fiberStatus(fiber, occupied);
        return <>
          <span className="fiber-status" data-status={status}>{fiberStatuses[status]}</span>
          <select aria-label={`Alterar estado · ${fiberLabel(fiber)}`} value={fiber.inventory_state ?? 'free'} disabled={saving}
            onChange={event => { void updateState(fiber.id, event.target.value as FiberState); }}>
            <option value="free">Operacional</option>
            <option value="reserved" disabled={occupied.has(fiber.id)}>Reservar</option>
            <option value="maintenance">Manutenção</option>
          </select>
        </>;
      }} />
    </>}
  </details>;
}
