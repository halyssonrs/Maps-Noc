import { useMemo, useState } from 'react';
import { ArrowDown, Cable, GitBranch, MapPin } from 'lucide-react';
import type { Inventory } from './inventory';
import { engineeringTopology, type CutScenario, type GraphGap } from './engineeringPaths';
import './engineeringTopology.css';

const PER_PAGE = 35;
const collator = new Intl.Collator('pt-BR', { numeric: true });

export function EngineeringTopology({ data, onLocateCable, onLocateAsset, onPreview }: {
  data: Inventory;
  onLocateCable?: (id: number) => void;
  onLocateAsset?: (id: number) => void;
  onPreview?: (preview: { cableIds: number[]; ctoIds: number[] } | null) => void;
}) {
  const graph = useMemo(() => engineeringTopology(data), [data]);
  const cables = useMemo(() => [...data.cables].sort((a, b) => collator.compare(a.code, b.code)), [data.cables]);
  const [cableId, setCableId] = useState('');
  const [fiberId, setFiberId] = useState('');
  const [cut, setCut] = useState<CutScenario | null>(null);
  const [ponId, setPonId] = useState('');
  const [page, setPage] = useState(0);
  const [ctoPage, setCtoPage] = useState(0);
  const eligibleFibers = (graph.fibersByCable.get(Number(cableId)) ?? []).slice().sort((a,b) => a.strand - b.strand);
  const chosenCable = cut && cables.find(cable => cable.id === cut.cableId);
  const result = useMemo(() => cut && chosenCable ? graph.simulate(cut) : null, [cut, chosenCable, graph]);
  const validRoot = graph.byRoot.has(Number(ponId)) ? Number(ponId) : graph.roots[0]?.id;
  const diagram = validRoot !== undefined ? graph.byRoot.get(validRoot) : undefined;
  const diagramRows = useMemo(() => {
    if (!diagram) return [];
    // Depth-first ordering of the rooted tree, without recursion: show
    // each complete branch together even when containment repeats a box.
    const roots = diagram.nodes.filter(node => node.parent === null);
    const children = new Map<number, typeof diagram.nodes>();
    for (const node of diagram.nodes) {
      if (node.parent === null) continue;
      const rows = children.get(node.parent) ?? [];
      rows.push(node);
      children.set(node.parent, rows);
    }
    const stack = roots.slice().reverse(), rows: typeof diagram.nodes = [];
    while (stack.length) {
      const node = stack.pop()!;
      rows.push(node);
      const next = children.get(node.port.id) ?? [];
      for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
    }
    return rows;
  }, [diagram]);
  const safePage = Math.min(page, Math.max(0, Math.ceil(diagramRows.length / PER_PAGE) - 1));
  const safeCtoPage = Math.min(ctoPage, Math.max(0, Math.ceil((result?.ctos.length ?? 0) / PER_PAGE) - 1));

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!cables.some(cable => cable.id === Number(cableId)) || (fiberId && !eligibleFibers.some(fiber => fiber.id === Number(fiberId)))) return;
    const scenario = { cableId: Number(cableId), fiberId: fiberId ? Number(fiberId) : null };
    const impact = graph.simulate(scenario);
    if (impact.reachedPons.size === 1) {
      setPonId(String([...impact.reachedPons][0]));
      setPage(0);
    }
    onPreview?.(null);
    setCut(scenario);
    setCtoPage(0);
  };
  return <section className="engineering-topology inv-stack" aria-label="Simulador e diagrama de topologia">
    <form className="inv-record inv-stack" onSubmit={submit} aria-label="Simular rompimento">
      <h3><Cable size={18} aria-hidden="true" /> Simulador de rompimento</h3>
      <p className="inv-muted">Veja o impacto estimado se uma fibra ou um segmento cadastrado deixar de passar sinal.
        A simulação não grava dados, não interrompe a rede nem gera alertas.</p>
      <div className="inv-form inv-grid">
        <label>Cabo do cenário<select required value={cableId} onChange={event => {
          setCableId(event.target.value); setFiberId(''); setCut(null); onPreview?.(null);
        }}>
          <option value="">Selecione um cabo</option>
          {cables.map(cable => <option key={cable.id} value={cable.id}>{cable.code} · {cable.name ?? cable.code}</option>)}
        </select></label>
        <label>Fibra do cenário<select value={fiberId} disabled={!cableId} onChange={event => {
          setFiberId(event.target.value); setCut(null); onPreview?.(null);
        }}>
          <option value="">Todas as fibras deste segmento</option>
          {eligibleFibers.map(fiber => <option key={fiber.id} value={fiber.id}>Fibra {fiber.strand}{fiber.inventory_state === 'reserved'
            ? ' · Reservada' : fiber.inventory_state === 'maintenance' ? ' · Manutenção' : ''}</option>)}
        </select></label>
      </div>
      <div className="inv-actions">
        <button type="submit" className="inv-primary" disabled={!cableId}>Simular rompimento</button>
        {cut && <button type="button" className="inv-secondary" onClick={() => { setCut(null); onPreview?.(null); }}>Limpar resultado</button>}
      </div>
    </form>
    {result && chosenCable && cut && <section className="optical-power-card" aria-label="Resultado da simulação">
      <h3>{chosenCable.code} · {cut.fiberId == null ? 'Segmento inteiro' : `Fibra ${graph.fibers.get(cut.fiberId)?.strand ?? 'indisponível'}`}</h3>
      {onLocateCable && <button type="button" className="inv-secondary" onClick={() => onLocateCable(chosenCable.id)}><MapPin size={14} /> Localizar cabo</button>}
      {onPreview && result.validatedFibers > 0 && <button type="button" className="inv-secondary"
        onClick={() => onPreview({ cableIds: [...result.affectedCables], ctoIds: result.ctos.map(({ asset }) => asset.id) })}>
        Mostrar simulação no mapa
      </button>}
      <dl>
        <div><dt>CTOs com alimentação atingida</dt><dd>{result.ctos.length}</dd></div>
        <div><dt>Clientes com serviço atingido</dt><dd>{result.customers}</dd></div>
        <div><dt>Serviços ativos atingidos</dt><dd>{result.services}</dd></div>
        <div><dt>PONs com trajeto atingido</dt><dd>{result.reachedPons.size}</dd></div>
      </dl>
      <p>{result.validatedFibers} de {result.totalFibers} fibras selecionadas com caminho documentado e inequívoco desde uma PON.</p>
      {(result.unresolved || !result.totalFibers) && <p role="status"><strong>Impacto inconclusivo nas ligações sem cadastro completo.</strong>
        {result.uncertainCustomers > 0 && ` ${result.uncertainCustomers} clientes adicionais com impacto indeterminado.`}
        {result.uncertainCtos > 0 && ` ${result.uncertainCtos} CTOs adicionais com impacto indeterminado.`}
        {' '}Ausência de caminho confirmado não significa ausência de impacto.</p>}
      <p className="inv-muted">Clientes contados uma vez pelos serviços ativos cadastrados, não pela disponibilidade em tempo real.
        Uma CTO pode ter outra entrada documentada fora da simulação. Só são considerados os vínculos registrados.</p>
      {result.ctos.length > 0 && <ul className="engineering-impact-list">
        {result.ctos.slice(safeCtoPage * PER_PAGE, (safeCtoPage + 1) * PER_PAGE).map(({ asset, mixed }) => <li key={asset.id}>
          <strong>{asset.code}</strong> · {mixed ? 'Há outra entrada documentada fora do cenário' : 'Alimentação documentada atingida'}
          {onLocateAsset && <button type="button" className="inv-secondary" onClick={() => onLocateAsset(asset.id)}>Localizar {asset.code}</button>}
        </li>)}
      </ul>}
      {result.ctos.length > PER_PAGE && <Pager label="CTOs" page={safeCtoPage} size={result.ctos.length} onPage={setCtoPage} />}
      {result.reachedPons.size > 1 && <div className="inv-actions">{[...result.reachedPons].map(id => <button
        key={id} type="button" className="inv-secondary" onClick={() => { setPonId(String(id)); setPage(0); }}>
        Ver {graph.trace.description(graph.trace.ports.get(id))}
      </button>)}</div>}
    </section>}
    <section className="inv-record inv-stack" aria-label="Diagrama óptico da PON">
      <h3><GitBranch size={18} aria-hidden="true" /> Diagrama óptico da PON</h3>
      <p className="inv-muted">Segue as ligações salvas da OLT às CTOs e às ONUs. A linha de cada etapa identifica de onde ela recebe sinal.
        Ramificações ambíguas não são preenchidas por suposição.</p>
      <div className="inv-form">
        <label>OLT e porta PON<select value={validRoot ?? ''} disabled={!graph.roots.length} onChange={event => {
          setPonId(event.target.value); setPage(0);
        }}>
          {!graph.roots.length && <option value="">Nenhuma PON cadastrada</option>}
          {graph.roots.map(root => <option key={root.id} value={root.id}>{graph.trace.description(root)}</option>)}
        </select></label>
      </div>
      {!!diagram && <>
        <p>{new Set(diagram.nodes.flatMap(node => node.incomingCto ? [node.incomingCto.id] : [])).size} CTO(s) com alimentação documentada
          {' · '}{diagram.gaps.length} apontamento(s) de topologia</p>
        {!!diagramRows.length && <ol className="engineering-path">
          {diagramRows.slice(safePage * PER_PAGE, (safePage + 1) * PER_PAGE).map(node => {
            const fiber = node.edge?.fiber_id != null ? graph.fibers.get(node.edge.fiber_id) : undefined;
            const impacted = result?.affectedNodes.has(node.port.id);
            return <li key={node.port.id} data-impacted={impacted ? 'true' : undefined} data-depth={node.depth}>
              <span className="engineering-node-depth" title={`Etapa ${node.depth + 1}`}>{node.depth + 1}</span>
              <div>
                {node.edge && <div className="engineering-node-edge">
                  <ArrowDown size={13} aria-hidden="true" /> {graph.trace.description(graph.trace.ports.get(node.parent!))}
                  {' · '}{graph.trace.connectionLabel(node.edge, 'downstream')}
                  {fiber && onLocateCable && <button type="button" className="inv-secondary"
                    onClick={() => onLocateCable(fiber.cable_id)}>Localizar trecho</button>}
                </div>}
                <strong>{node.asset.code} · {node.port.label}</strong>
                {node.incomingCto && <span className="engineering-tag">CTO · {node.incomingCto.code}</span>}
                {impacted && <span className="engineering-tag">Atingido na simulação</span>}
                {node.incomingCto && onLocateAsset && <button type="button" className="inv-secondary"
                  onClick={() => onLocateAsset(node.incomingCto!.id)}>Localizar CTO</button>}
              </div>
            </li>;
          })}
        </ol>}
        {diagramRows.length > PER_PAGE && <Pager label="etapas" page={safePage} size={diagramRows.length} onPage={setPage} />}
        {!!diagram.gaps.length && <GapList key={validRoot} gaps={diagram.gaps} description={id => graph.trace.description(graph.trace.ports.get(id))} />}
      </>}
    </section>
  </section>;
}

function GapList({ gaps, description }: {
  gaps: GraphGap[];
  description: (id: number) => string;
}) {
  const [page, setPage] = useState(0);
  const safe = Math.min(page, Math.max(0, Math.ceil(gaps.length / PER_PAGE) - 1));
  return <details className="engineering-gaps" open>
    <summary>Lacunas e ambiguidades ({gaps.length})</summary>
    <ul>{gaps.slice(safe * PER_PAGE, (safe + 1) * PER_PAGE).map((gap, index) => <li key={safe * PER_PAGE + index}>
      <strong>{description(gap.portId)}</strong> · {gap.kind === 'ambiguous' ? 'Ambíguo' : 'Incompleto'}: {gap.reason}
    </li>)}</ul>
    {gaps.length > PER_PAGE && <Pager label="apontamentos" page={safe} size={gaps.length} onPage={setPage} />}
  </details>;
}

function Pager({ label, page, size, onPage }: { label: string; page: number; size: number; onPage: (page: number) => void }) {
  return <div className="inv-actions" aria-label={`Paginação de ${label}`}>
    <button type="button" className="inv-secondary" disabled={page <= 0} onClick={() => onPage(page - 1)}>Anterior</button>
    <span>{page * PER_PAGE + 1}–{Math.min((page + 1) * PER_PAGE, size)} de {size} {label}</span>
    <button type="button" className="inv-secondary" disabled={(page + 1) * PER_PAGE >= size}
      onClick={() => onPage(page + 1)}>Próxima</button>
  </div>;
}
