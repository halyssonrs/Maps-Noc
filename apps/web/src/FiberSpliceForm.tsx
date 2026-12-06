import { useState } from 'react';
import { FiberSwatch } from './CableInterior';
import { cableFiberLayout, colorStandards, fiberLabel, type LaidFiber } from './cableLayout';
import type { Fiber, Inventory } from './inventory';

const spliceLocations = new Set(['cto', 'splice', 'dio', 'odf']);
interface Option { fiber: LaidFiber; cable: string; standard: string }

function FiberEnd({ label, options, value, onChange }: {
  label: string; options: Option[]; value: string; onChange: (id: string) => void;
}) {
  const selected = options.find(({ fiber }) => String(fiber.id) === value);
  return <label>{label}<select value={value} onChange={event => onChange(event.target.value)} required>
    <option value="">Selecione uma fibra</option>
    {options.map(({ fiber, cable, standard }) => <option key={fiber.id} value={fiber.id}>{cable} · {fiberLabel(fiber)} · {standard}</option>)}
  </select>
    {selected && <small><FiberSwatch {...selected.fiber} />{selected.cable} · {fiberLabel(selected.fiber)} · {selected.standard}</small>}
  </label>;
}

export function FiberSpliceForm({ data, pending, onSubmit }: {
  data: Inventory; pending: boolean; onSubmit: (input: { upstream_fiber_id: number; downstream_fiber_id: number; notes: string }) => void;
}) {
  const [asset, setAsset] = useState('');
  const [up, setUp] = useState('');
  const [down, setDown] = useState('');
  const incoming = new Set(data.links.map(link => link.downstream_port_id));
  const outgoing = new Set(data.links.map(link => link.upstream_port_id));
  const localPorts = new Set(data.ports.filter(port => port.asset_id === Number(asset)).map(port => port.id));
  const ends = data.links.filter(link => link.fiber_id !== null);
  const upIds = new Set(ends.filter(link => localPorts.has(link.downstream_port_id) && !outgoing.has(link.downstream_port_id)).map(link => link.fiber_id));
  const downIds = new Set(ends.filter(link => localPorts.has(link.upstream_port_id) && !incoming.has(link.upstream_port_id)).map(link => link.fiber_id));
  const fibersByCable = new Map<number, Fiber[]>();
  for (const fiber of data.fibers) {
    if (upIds.has(fiber.id) || downIds.has(fiber.id)) fibersByCable.set(fiber.cable_id, []);
  }
  for (const fiber of data.fibers) fibersByCable.get(fiber.cable_id)?.push(fiber);
  const options = data.cables.filter(cable => fibersByCable.has(cable.id)).flatMap(cable => {
    const template = data.cable_templates.find(model => model.id === cable.template_id);
    const groups = cableFiberLayout(cable, template, fibersByCable.get(cable.id) ?? []);
    return [...groups.values()].flatMap(group => group.fibers.filter(fiber => fiber.status !== 'maintenance')
      .map(fiber => ({ fiber, cable: cable.code, standard: colorStandards[template?.color_standard ?? 'legacy'] })));
  });
  const origins = options.filter(({ fiber }) => upIds.has(fiber.id));
  const source = origins.find(({ fiber }) => String(fiber.id) === up);
  const destinations = options.filter(({ fiber }) => downIds.has(fiber.id) && fiber.cable_id !== source?.fiber.cable_id);
  const ready = Boolean(source && destinations.some(({ fiber }) => String(fiber.id) === down));

  return <form className="inv-form" onSubmit={event => {
    event.preventDefault();
    if (!ready) return;
    onSubmit({ upstream_fiber_id: Number(up), downstream_fiber_id: Number(down), notes: String(new FormData(event.currentTarget).get('notes') ?? '') });
  }}>
    <p className="inv-muted">Cadastre as duas ligações de fibra terminadas em portas do mesmo equipamento. Depois, selecione a fibra de entrada e a de saída.</p>
    <label>Equipamento da fusão<select required value={asset} onChange={event => { setAsset(event.target.value); setUp(''); setDown(''); }}>
      <option value="">Selecione o equipamento</option>
      {data.assets.filter(record => spliceLocations.has(record.kind)).map(record => <option key={record.id} value={record.id}>{record.code} · {record.name}</option>)}
    </select></label>
    {asset && <>
      <FiberEnd label="Fibra de entrada" options={origins} value={up} onChange={value => { setUp(value); setDown(''); }} />
      <FiberEnd label="Fibra de saída" options={source ? destinations : []} value={down} onChange={setDown} />
    </>}
    <label>Documentação da fusão<textarea name="notes" rows={2} maxLength={8000} /></label>
    <button className="inv-primary" type="submit" disabled={!ready || pending}>Registrar fusão</button>
  </form>;
}
