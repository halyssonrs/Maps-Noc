import { ArrowRight, Link2, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { InventoryPages } from './InventoryPages';
import { FiberSpliceForm } from './FiberSpliceForm';
import { fiberStatus } from './cableLayout';
import { OpticalConnectionEditor } from './OpticalConnectionEditor';
import { linkTitles, requestInventory, type Inventory, type LinkKind, type Port } from './inventory';

function PortOptions({ label, name, ports, code }: { label: string; name: string; ports: Port[]; code: (port: Port) => string }) {
  const [query, setQuery] = useState('');
  const remaining = query.trim() ? ports.filter((port) => code(port).toLowerCase().includes(query.trim().toLowerCase())) : ports;
  return <>
    {ports.length > 150 && <label>Filtrar {label.toLowerCase()}
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Código do equipamento ou rótulo da porta" />
    </label>}
    <label>{label}<select key={query} name={name} required defaultValue="">
      <option value="" disabled>Selecione uma porta</option>
      {remaining.slice(0, 150).map((port) => <option key={port.id} value={port.id}>{code(port)}</option>)}
    </select></label>
  </>;
}

export function InventoryConnections({ data, onSaved }: { data: Inventory; onSaved: () => Promise<void> }) {
  const [kind, setKind] = useState<LinkKind>('fiber');
  const [removing, setRemoving] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const [formKey, setFormKey] = useState(0);
  const [page, setPage] = useState(0);
  const [visual, setVisual] = useState(true);
  const [ready, setReady] = useState(false);
  const [spliceOpen, setSpliceOpen] = useState(false);
  const ports = new Map(data.ports.map((port) => [port.id, port]));
  const assetCodes = new Map(data.assets.map(({ id, code }) => [id, code]));
  const cables = new Map(data.cables.map((cable) => [cable.id, cable]));
  const fibers = new Map(data.fibers.map((fiber) => [fiber.id, fiber]));
  const links = new Map(data.links.map(link => [link.id, link]));
  const occupiedFibers = new Set(data.links.flatMap(({ fiber_id }) => fiber_id === null ? [] : [fiber_id]));
  const incomingPorts = new Set(data.links.map(({ downstream_port_id }) => downstream_port_id));
  const outgoingPorts = new Set(data.links.filter(({ kind }) => kind !== 'split').map(({ upstream_port_id }) => upstream_port_id));
  const portCode = (port: Port) => `${assetCodes.get(port.asset_id) ?? 'Equipamento'} · ${port.label}`;
  const total = Math.max(1, Math.ceil(data.links.length / 25));
  const currentPage = Math.min(page, total - 1);
  const upstreamPorts = data.ports.filter(({ direction, id }) => direction &&
    (kind !== 'fiber' || direction === 'out') && (kind !== 'split' || direction === 'in') &&
    (kind === 'split' || !outgoingPorts.has(id)));
  const downstreamPorts = data.ports.filter(({ direction, id }) => direction && !incomingPorts.has(id) &&
    (kind !== 'fiber' || direction === 'in') && (kind !== 'split' || direction === 'out'));
  const availableFibers = data.fibers.filter(fiber => fiberStatus(fiber, occupiedFibers) === 'free');
  const describeFiber = (fiber?: number | null) => {
    const strand = fiber == null ? undefined : fibers.get(fiber);
    if (!strand) return '';
    const cable = cables.get(strand.cable_id);
    const tube = strand.tube_number ? ` · tubo ${strand.tube_number}/${strand.position_in_tube}` : '';
    return `${cable?.code ?? 'Cabo'} · fibra ${strand.strand}${tube}`;
  };

  async function run(operation: () => Promise<unknown>) {
    setPending(true);
    setFailure('');
    try {
      await operation();
      setRemoving(null);
      await onSaved();
      setReady(false);
      setFormKey((value) => value + 1);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível atualizar a ligação.');
    } finally {
      setPending(false);
    }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (visual && !ready) return;
    const form = new FormData(event.currentTarget);
    void run(() => requestInventory('/links', { method: 'POST', body: JSON.stringify({
      kind, upstream_port_id: Number(form.get('upstream')), downstream_port_id: Number(form.get('downstream')),
      fiber_id: kind === 'fiber' ? Number(form.get('fiber')) : null, notes: String(form.get('notes') ?? ''),
    }) }));
  }

  return <div className="inv-stack">
    <form className="inv-form" onSubmit={create} key={formKey}>
      <h3 className="inv-section-title"><Link2 size={17} /> Nova ligação</h3>
      <div className="inv-actions"><button type="button" className="inv-secondary" onClick={() => { setVisual(value => !value); setReady(false); }}>{visual ? 'Usar formulário clássico' : 'Usar editor visual'}</button></div>
      <label>Tipo de ligação<select value={kind} onChange={(event) => { setKind(event.target.value as LinkKind); setReady(false); }}>
        {Object.entries(linkTitles).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
      </select></label>
      {visual ? <OpticalConnectionEditor key={kind} data={data} kind={kind} upstreamPorts={upstreamPorts} downstreamPorts={downstreamPorts} availableFibers={availableFibers} onChange={setReady} /> : <>
      <PortOptions key={`up-${kind}`} label="Porta a montante" name="upstream" code={portCode}
        ports={upstreamPorts} />
      <PortOptions key={`down-${kind}`} label="Porta a jusante" name="downstream" code={portCode}
        ports={downstreamPorts} />
      {kind === 'fiber' && <label>Fibra disponível<select name="fiber" required defaultValue="">
        <option value="" disabled>Selecione cabo e fibra</option>
        {availableFibers.map(({ id, cable_id, strand }) =>
          <option key={id} value={id}>{cables.get(cable_id)?.code} · fibra {strand}</option>)}
      </select></label>}</>}
      <label>Documentação da ligação<textarea name="notes" rows={2} maxLength={8000} /></label>
      <button className="inv-primary" type="submit" disabled={pending || (visual && !ready)}><Plus size={16} /> Cadastrar ligação</button>
    </form>
    <details className="inv-record" onToggle={event => setSpliceOpen(event.currentTarget.open)}>
      <summary>Fundir fibras de dois cabos</summary>
      {spliceOpen && <FiberSpliceForm key={formKey} data={data} pending={pending} onSubmit={input => {
        void run(() => requestInventory('/fiber-splices', { method: 'POST', body: JSON.stringify(input) }));
      }} />}
    </details>
    {failure && <p role="alert" className="inv-error">{failure}</p>}
    <section className="inv-stack">
      <h3 className="inv-section-title">Ligações cadastradas <span className="inv-count">{data.links.length}</span></h3>
      {!data.links.length && <p className="inv-muted">Cadastre portas e fibras para montar o caminho óptico.</p>}
      {data.links.slice(currentPage * 25, (currentPage + 1) * 25).map((link) => {
        const upstream = ports.get(link.upstream_port_id);
        const downstream = ports.get(link.downstream_port_id);
        const fiber = link.fiber_id === null ? undefined : fibers.get(link.fiber_id);
        return <article className="inv-record" key={link.id}>
          <div className="inv-record-title"><strong>{link.continuous ? 'Passagem sem corte' : link.splice_in_edge_id ? 'Fusão de fibras' : linkTitles[link.kind]}</strong>
            <button type="button" className="plain-button" onClick={() => setRemoving(link.id)} aria-label={`Remover ligação ${link.id}`}><Trash2 size={15} /></button>
          </div>
          <p>{upstream && portCode(upstream)} <ArrowRight size={12} /> {downstream && portCode(downstream)}</p>
          {fiber && <small>{cables.get(fiber.cable_id)?.code} · fibra {fiber.strand}</small>}
          {link.splice_in_edge_id && link.splice_out_edge_id && <small>
            {describeFiber(links.get(link.splice_in_edge_id)?.fiber_id)} → {describeFiber(links.get(link.splice_out_edge_id)?.fiber_id)}
          </small>}
          {link.notes && <small className="inv-notes">{link.notes}</small>}
          {removing === link.id && <div className="inv-actions">
            <button type="button" className="inv-secondary" onClick={() => setRemoving(null)}>Cancelar</button>
            <button type="button" className="inv-danger" disabled={pending}
              onClick={() => void run(() => requestInventory(`/links/${link.id}`, { method: 'DELETE' }))}>Confirmar remoção</button>
          </div>}
        </article>;
      })}
      <InventoryPages page={currentPage} total={total} onPage={setPage} />
    </section>
  </div>;
}
