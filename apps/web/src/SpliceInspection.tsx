import { Route } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { FiberSwatch } from './CableInterior';
import { handleId, type BoxNode, type Side, type Terminal, type spliceDiagram } from './spliceDiagram';

type Diagram = ReturnType<typeof spliceDiagram>;
type Occupied = ReadonlySet<string>;

function Fold({ title, children }: { title: ReactNode; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details className="splice-inspection-fold" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{title}</summary>
    {open && children()}
  </details>;
}

const roleLabel: Record<Side, string> = { source: 'Origem', target: 'Destino' };

function TerminalRow({ terminal, occupied, selected, allowSelection, onSelect, onTrace, onFocus, focused }: {
  terminal: Terminal; occupied: Occupied; selected: readonly string[]; allowSelection: boolean; onSelect: (side: Side, key: string) => void; onTrace?: () => void; onFocus?: () => void; focused?: boolean;
}) {
  const blocked = terminal.status === 'reserved' ? 'Reservada' : terminal.status === 'maintenance' ? 'Em manutenção' : null;
  return <li>
    {onFocus ? <button type="button" className="splice-fiber-focus" onClick={onFocus}
      aria-pressed={Boolean(focused)} aria-label={`Destacar ${terminal.label} nesta caixa`}><FiberSwatch {...terminal} />{terminal.label}</button>
      : <span><FiberSwatch {...terminal} />{terminal.label}
        {terminal.direction && <small> · {terminal.direction === 'in' ? 'Entrada' : 'Saída'}</small>}
      </span>}
    {!terminal.sides.length && <small> {terminal.note ?? 'Sem ponta local identificada'}</small>}
    <div className="splice-terminal-choices">
      {terminal.sides.map(side => {
        const key = handleId(terminal.end, side);
        const used = occupied.has(key);
        const label = blocked ?? (used ? 'Ocupada' : 'Livre');
        return <span key={side}>
          <small data-busy={used || Boolean(blocked)}>{roleLabel[side]} · {label}</small>
          <button type="button" className="inv-secondary" aria-label={`Usar ${terminal.label} como ${roleLabel[side].toLowerCase()}`}
            aria-pressed={selected.includes(key)} disabled={!allowSelection || used || Boolean(blocked)}
            onClick={() => onSelect(side, key)}>{roleLabel[side]}</button>
        </span>;
      })}
    </div>
    {onTrace && <button className="inv-secondary splice-trace-action" type="button" aria-label={`Rastrear ${terminal.label}`}
      onClick={onTrace}><Route size={14} /> Rastrear fibra</button>}
  </li>;
}

export function SpliceInspection({ diagram, occupied, selected, allowSelection, onSelect, onEdge, onCable, allowCable, onTraceFiber, onFocusFiber, focusedFiberId, dio = false }: {
  focusedFiberId?: number; onFocusFiber?: (id: number) => void;
  dio?: boolean; diagram: Diagram; occupied: Occupied; selected: readonly string[]; allowSelection: boolean; onSelect: (side: Side, key: string) => void;
  onEdge: (id: string) => void; onCable: (id: number) => void; allowCable: boolean; onTraceFiber: (cableId: number, fiberId: number) => void;
}) {
  const nodes = useMemo(() => new Map(diagram.nodes.map(node => [node.id, node.data])), [diagram.nodes]);
  const cables = diagram.nodes.filter(node => node.data.category === 'cable');
  const components = diagram.nodes.filter(node => node.data.category !== 'cable');
  const splitters = components.filter(node => node.data.asset?.kind === 'splitter' || node.data.draftId);
  const incoming = cables.filter(node => node.data.cableSides?.includes('source')).length;
  const outgoing = cables.filter(node => node.data.cableSides?.includes('target')).length;
  const continuityCount = diagram.edges.filter(edge=>edge.data?.label==='Passagem sem corte'&&!edge.data?.pending).length;
  const fusionCount = diagram.edges.filter(edge => edge.data?.label === 'Fusão' && !edge.data?.pending).length;
  function terminals(group: BoxNode['data']['groups'][number], cableId?: number) {
    return <ul className="splice-inspection-list">{group.terminals.map(terminal => {
      const fiber = terminal.end.kind === 'fiber' ? terminal.end.fiber_id : null;
      return <TerminalRow key={handleId(terminal.end, 'source')} terminal={terminal} occupied={occupied}
        selected={selected} allowSelection={allowSelection} onSelect={onSelect} focused={fiber != null && fiber === focusedFiberId}
        onFocus={fiber != null && onFocusFiber ? () => onFocusFiber(fiber) : undefined}
        onTrace={allowCable && cableId != null && fiber != null ? () => onTraceFiber(cableId, fiber) : undefined} />;
    })}</ul>;
  }
  function title(id: string, handle?: string | null) {
    return [nodes.get(id)?.label, handle ? diagram.handles.get(handle)?.terminal.label : undefined].filter(Boolean).join(' · ');
  }
  return <section className="splice-overview" aria-label={dio ? 'Bandeja de fusões' : 'Visão da caixa'}>
    <h3>{dio ? 'Bandeja de fusões' : 'Visão da caixa'}</h3>
    <p className="splice-overview-counts"><span>{incoming} de entrada</span><span>{outgoing} de saída</span>
      {!dio && <span>{splitters.length} {splitters.length === 1 ? 'splitter' : 'splitters'}</span>}<span>{fusionCount} {fusionCount === 1 ? 'fusão salva' : 'fusões salvas'}</span>{continuityCount>0&&<span>{continuityCount} FO em passagem sem corte</span>}</p>
    <div className="splice-inspection-section" role="group" aria-label={dio ? 'Cabos do DIO' : 'Cabos da caixa'}>
      <h4>{dio ? 'Cabos do DIO' : 'Cabos da caixa'}</h4>
      {dio && <p className="inv-muted">Cadastre este DIO/ODF como extremidade de cada cabo no mapa. Um cabo deve chegar ao painel e o outro deve sair dele, conforme as pontas A e Z cadastradas.</p>}
      {!dio && cables.length === 1 && <p className="inv-muted">Há somente um cabo nesta caixa. Para fundir fibras de cabos diferentes, vincule também o outro cabo. Para conectar ao splitter, cadastre ou escolha o splitter desta caixa.</p>}
      {!dio && !cables.length && <p className="inv-muted">Nenhum cabo vinculado a esta caixa. Indique a caixa como extremidade na ficha do cabo ou registre uma terminação óptica.</p>}
      {cables.map(({ id, data }) => {
        const directions = [data.cableSides?.includes('source') ? 'Entrada' : '', data.cableSides?.includes('target') ? 'Saída' : ''].filter(Boolean);
        return <Fold key={id} title={<>{data.label} <small>{directions.join(' e ') || 'Sem direção identificada'}</small></>}>{() => <>
          {data.cableId != null && <button type="button" className="inv-secondary" disabled={!allowCable}
            onClick={() => onCable(data.cableId!)}>Ver cabo {data.label}</button>}
          {!allowCable && <p className="inv-muted">Salve ou desfaça o rascunho para rastrear uma fibra.</p>}
          {!data.groups.length && <p className="inv-muted">Sem fibras cadastradas.</p>}
          {data.groups.map((group, index) => <Fold key={index} title={<>
            <FiberSwatch {...group.mark} />{group.title} <small>{group.terminals.length} FO</small>
          </>}>{() => terminals(group, data.cableId)}</Fold>)}
        </>}</Fold>;
      })}
    </div>
    {!dio && <div className="splice-inspection-section" role="group" aria-label="Splitters e portas">
      <h4>Splitters e portas</h4>
      {components.map(({ id, data }) => <Fold key={id} title={<>{data.label} <small>{data.detail}</small></>}>{() => <>
        {data.groups.some(group => group.terminals.length) ? data.groups.map((group, index) => <div key={index}>{terminals(group)}</div>) :
          <p className="inv-muted">Sem portas ópticas cadastradas.</p>}
      </>}</Fold>)}
    </div>}
    <div className="splice-inspection-section" role="group" aria-label="Fusões e ligações">
      <h4>Fusões e ligações</h4>
      {diagram.edges.length ? <Fold title={`Ver ${diagram.edges.length} ${diagram.edges.length === 1 ? 'ligação' : 'ligações'}`}>
        {() => <ul className="splice-inspection-list">{diagram.edges.map(edge => <li key={edge.id}>
          <button type="button" className="splice-edge-choice" onClick={() => onEdge(edge.id)}>
            <strong>{String(edge.data?.label ?? 'Ligação óptica')} · {edge.data?.pending ? 'Rascunho' : 'Salva'}</strong>
            <span>{edge.data?.references?.source ?? title(edge.source, edge.sourceHandle)} → {edge.data?.references?.target ?? title(edge.target, edge.targetHandle)}</span>
          </button>
        </li>)}</ul>}
      </Fold> : <p className="inv-muted">{dio ? 'Nenhuma fusão na bandeja deste DIO.' : 'Não há ligações visíveis no diagrama desta caixa.'}</p>}
    </div>
  </section>;
}
