import { useState } from 'react';
import { ArrowDown, Cable, GitBranch } from 'lucide-react';
import { portLabel, type Fiber, type Inventory, type LinkKind, type Port } from './inventory';

// Illustrative palette; the number remains the authoritative fiber identifier.
const palette = ['#4a91ff', '#ff9b47', '#50bf77', '#9c7458', '#a5abb6', '#f3f4f6', '#f85e65', '#17191f', '#f4d64e', '#a87bfa', '#f797c7', '#49d5d7'];
export const fiberColor = (strand: number) => palette[(strand - 1) % palette.length];

function PortPicker({ label, data, ports, selected, onSelect }: { label: string; data: Inventory; ports: Port[]; selected: number | null; onSelect: (id: number | null) => void }) {
  const [asset, setAsset] = useState('');
  const eligibleAssets = new Set(ports.map(port => port.asset_id));
  const assets = data.assets.filter(item => eligibleAssets.has(item.id));
  const options = ports.filter(port => port.asset_id === Number(asset));
  return <fieldset className="optical-picker">
    <legend>{label}</legend>
    <label>Equipamento<select value={asset} onChange={event => { setAsset(event.target.value); onSelect(null); }}>
      <option value="">Selecione o equipamento</option>
      {assets.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
    </select></label>
    {asset && <div className="optical-tiles" role="group" aria-label={`Portas ${label.toLowerCase()}`}>
      {options.map(port => <button key={port.id} type="button" aria-pressed={selected === port.id} onClick={() => onSelect(port.id)}>{port.label}</button>)}
    </div>}
    {!assets.length && <p className="inv-muted">Nenhuma porta disponível.</p>}
  </fieldset>;
}

export function OpticalConnectionEditor({ data, kind, upstreamPorts, downstreamPorts, availableFibers, onChange }: {
  data: Inventory; kind: LinkKind; upstreamPorts: Port[]; downstreamPorts: Port[]; availableFibers: Fiber[];
  onChange: (ready: boolean) => void;
}) {
  const [up, setUp] = useState<number | null>(null);
  const [down, setDown] = useState<number | null>(null);
  const [cable, setCable] = useState('');
  const [fiber, setFiber] = useState<number | null>(null);
  const ready = (a: number | null, b: number | null, f: number | null) => onChange(a !== null && b !== null && a !== b && (kind !== 'fiber' || f !== null));
  const name = (id: number | null) => { const port = data.ports.find(item => item.id === id); return port ? portLabel(port, data) : 'Selecione uma porta'; };
  const available = new Set(availableFibers.map(item => item.id));
  const selectedFiber = data.fibers.find(item => item.id === fiber);
  const sourcePort = upstreamPorts.find(item => item.id === up);
  const sourceAsset = data.assets.find(item => item.id === sourcePort?.asset_id);
  const assetKinds = new Map(data.assets.map(item => [item.id, item.kind]));
  const origins = upstreamPorts.filter(port => kind === 'split' ? ['splitter', 'dio'].includes(assetKinds.get(port.asset_id) ?? '') : assetKinds.get(port.asset_id) !== 'ont');
  const destinations = !sourcePort ? [] : downstreamPorts.filter(port => {
    if (sourcePort.asset_id === port.asset_id) return sourcePort.direction === 'in' && port.direction === 'out' &&
      (kind === 'split' && ['splitter', 'dio'].includes(sourceAsset?.kind ?? '') || kind === 'patch' && ['cto', 'splice', 'odf'].includes(sourceAsset?.kind ?? ''));
    return kind !== 'split' && sourcePort.direction === 'out' && port.direction === 'in' && assetKinds.get(port.asset_id) !== 'olt';
  });
  const cableRecord = data.cables.find(item => item.id === Number(cable));
  const template = data.cable_templates.find(item => item.id === cableRecord?.template_id);
  const groups = new Map<number, Fiber[]>();
  for (const item of data.fibers.filter(item => item.cable_id === Number(cable))) {
    const tube = template?.fibers_per_tube ? Math.floor((item.strand - 1) / template.fibers_per_tube) + 1 : 0;
    groups.set(tube, [...(groups.get(tube) ?? []), item]);
  }
  return <div className="optical-editor">
    <PortPicker label="Origem" data={data} ports={origins} selected={up} onSelect={id => { setUp(id); setDown(null); ready(id, null, fiber); }} />
    <ArrowDown className="optical-arrow" size={18} aria-hidden="true" />
    {kind === 'fiber' && <fieldset className="optical-picker"><legend><Cable size={14} /> Cabo e fibra</legend>
      <label>Cabo<select value={cable} onChange={event => { setCable(event.target.value); setFiber(null); ready(up, down, null); }}>
        <option value="">Selecione o cabo</option>{data.cables.map(item => <option key={item.id} value={item.id}>{item.code}</option>)}
      </select></label>
      {[...groups].map(([tube, fibers]) => <section key={tube}><h4>{tube ? `Tubo ${tube}` : 'Fibras'}</h4>
        <div className="optical-tiles" role="group" aria-label={tube ? `Fibras do tubo ${tube}` : 'Fibras do cabo'}>
          {fibers.map(item => <button key={item.id} type="button" disabled={!available.has(item.id)} aria-pressed={fiber === item.id}
            onClick={() => { setFiber(item.id); ready(up, down, item.id); }}><span className="fiber-dot" style={{ backgroundColor: fiberColor(item.strand) }} />Fibra {item.strand} <small>{available.has(item.id) ? 'Livre' : 'Em uso'}</small></button>)}
        </div></section>)}
      <p className="inv-muted">Cores ilustrativas; confirme a identificação física do cabo.</p>
    </fieldset>}
    <PortPicker key={up ?? 'none'} label="Destino" data={data} ports={destinations} selected={down} onSelect={id => { setDown(id); ready(up, id, fiber); }} />
    <div className="optical-preview" aria-label="Prévia da conexão"><GitBranch size={15} /> <strong>Prévia da conexão</strong><span>{name(up)}</span><span className="optical-path" style={{ borderColor: selectedFiber ? fiberColor(selectedFiber.strand) : undefined }}>{selectedFiber ? `${cableRecord?.code} · Fibra ${selectedFiber.strand}` : kind === 'split' ? 'Divisão interna' : kind === 'patch' ? 'Emenda / jumper' : 'Selecione uma fibra'}</span><span>{name(down)}</span></div>
    <input type="hidden" name="upstream" value={up ?? ''} /><input type="hidden" name="downstream" value={down ?? ''} /><input type="hidden" name="fiber" value={fiber ?? ''} />
  </div>;
}
