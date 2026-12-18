import './opticalDiagramView.css';
import { ManualTraceOtdr } from './ManualTraceOtdr';
import { ArrowLeft, Crosshair, GitFork, Pencil, Route, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import type { FeatureCollection } from 'geojson';
import { FiberPower } from './OpticalPowerPanel';
import { RouteOpticalPower } from './RouteOpticalPower';
import { SangriaPanel } from './SangriaPanel';
import { FiberSwatch } from './CableInterior';
import { cableFiberLayout, fiberStatus, fiberStatuses, type LaidFiber } from './cableLayout';
import { indexCableTrace, traceDirections, traceScopes, type TraceScope } from './cableTrace';
import { requestInventory, type CableRecord, type Inventory } from './inventory';

export function CableDiagram({ data, cable, initialFiberId, autoTrace, onClose, onBox, onMap, onEdit, onInitialized, onSangria }: {
  data: Inventory; cable: CableRecord; initialFiberId?: number; autoTrace?: boolean; onClose: () => void;
  onInitialized?: () => Promise<void>; onSangria?: (boxId: number) => Promise<void>; onEdit?: (mode: 'edit' | 'ends') => void; onBox: (boxId: number, fiberId?: number) => void; onMap: (features: FeatureCollection, downstream?: ReturnType<ReturnType<typeof indexCableTrace>['knownDownstream']>) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const openingControl = useRef<HTMLElement | null>(null);
  const [showSangria,setShowSangria] = useState(false);
  const [initBusy, setInitBusy] = useState(false);
  const [initError, setInitError] = useState('');
  const [initSaved, setInitSaved] = useState(false);
  const [strandInput, setStrandInput] = useState('');
  const [tubeInput, setTubeInput] = useState(cable.template_id ? '' : String(cable.tube_count ?? ''));
  const [fiberId, setFiberId] = useState(initialFiberId);
  const [animateTrace, setAnimateTrace] = useState(false);
  const [tracing, setTracing] = useState(Boolean(autoTrace));
  const [scope, setScope] = useState<TraceScope>('both');
  const routePanel = useRef<HTMLElement>(null);
  const index = useMemo(() => indexCableTrace(data), [data]);
  const template = data.cable_templates.find(item => item.id === cable.template_id);
  const groups = useMemo(() => {
    const fibers = data.fibers.filter(fiber => fiber.cable_id === cable.id).sort((a, b) => a.strand - b.strand);
    return [...cableFiberLayout(cable, template, fibers)].sort(([a], [b]) => a - b);
  }, [cable, data.fibers, template]);
  const [expanded, setExpanded] = useState(() => new Set(
    groups.filter(([, group], i) => initialFiberId ? group.fibers.some(fiber => fiber.id === initialFiberId) : i === 0).map(([tube]) => tube),
  ));
  const fiber = groups.flatMap(([, group]) => group.fibers).find(item => item.id === fiberId);
  const segment = fiber && index.fiberLinks.get(fiber.id);
  const path = useMemo(() => tracing && fiber ? index.trace(fiber) : undefined, [fiber, index, tracing]);
  const visibleDirections = traceDirections(scope);
  const hasDocumentedSteps = Boolean(path && visibleDirections.some(direction =>
    path[direction].steps.some(step => index.ports.has(step.from) && index.ports.has(step.to))));
  const occupied = useMemo(() => new Set(index.fiberLinks.keys()), [index]);
  const count = groups.reduce((sum, [, group]) => sum + group.fibers.length, 0);

  useEffect(() => {
    const element = dialog.current;
    openingControl.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element?.showModal();
    return () => {
      element?.close();
      openingControl.current?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (tracing) routePanel.current?.scrollIntoView({ block: 'nearest' });
  }, [tracing]);

  async function initialize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (initBusy || initSaved || !onInitialized || (cable.template_id && !template)) return;
    const strands = template?.strand_count ?? Number(strandInput);
    const tubes = template || tubeInput === '' ? null : Number(tubeInput);
    if (!Number.isInteger(strands) || strands < 1 || strands > 864 ||
        (tubes != null && (!Number.isInteger(tubes) || tubes < 1 || strands % tubes !== 0 || strands / tubes > 24))) {
      setInitError('Confira a quantidade: tubos uniformes devem ter entre 1 e 24 fibras cada.'); return;
    }
    setInitBusy(true); setInitError('');
    try {
      await requestInventory(`/cables/${cable.id}/initialize-fibers`, { method: 'POST',
        body: JSON.stringify({ strand_count: strands, tube_count: tubes }) });
      setInitSaved(true);
      await onInitialized();
    } catch (error) {
      setInitError(error instanceof Error ? error.message : 'Não foi possível cadastrar as fibras.');
    } finally { setInitBusy(false); }
  }

  useEffect(() => {
    if (initSaved && groups.length) setExpanded(new Set(groups.map(([tube]) => tube)));
  }, [initSaved, groups]);

  function reference(end: 'origin' | 'destination') {
    const site = data.sites.find(item => item.id === cable[`${end}_site_id`]);
    const asset = data.assets.find(item => item.id === cable[`${end}_asset_id`]);
    const record = site ?? asset;
    return record ? `${record.code}${record.name === record.code ? '' : ` · ${record.name}`}` : 'Não cadastrada';
  }
  function canOpenFusion(asset: typeof data.assets[number] | undefined) {
    return asset && (asset.kind === 'cto' || asset.kind === 'splice' ||
      (onEdit && (asset.kind === 'dio' || asset.kind === 'odf'))) ? asset : undefined;
  }
  function endpointBox(end: 'origin' | 'destination') {
    const asset = data.assets.find(item => item.id === cable[`${end}_asset_id`]);
    return canOpenFusion(asset);
  }
  function select(item: LaidFiber) {
    setFiberId(item.id);
    setTracing(false);
    setScope('both');
  }
  return <dialog ref={dialog} className="cable-diagram" aria-labelledby="cable-diagram-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="cable-diagram-header">
      <div><p>Inventário óptico</p><h1 id="cable-diagram-title">Diagrama do cabo · {cable.code}</h1>
        <p>{cable.name}{cable.physical_cable_code && ` · Cabo físico ${cable.physical_cable_code}`} · {count} FO{groups.some(([tube]) => tube > 0) ? ` · ${groups.filter(([tube]) => tube > 0).length} tubos` : ''}</p></div>
      <div className="inv-actions">
        {onEdit && <>
          <button type="button" className="inv-secondary" onClick={() => onEdit('ends')}><GitFork size={16} /> Vincular pontas</button>
          {onSangria && <button type="button" className="inv-secondary" onClick={()=>setShowSangria(value=>!value)} aria-expanded={showSangria}>Fazer sangria</button>}
          <button type="button" className="inv-secondary" onClick={() => onEdit('edit')}><Pencil size={16} /> Editar cabo</button>
        </>}
        <button type="button" className="inv-secondary" aria-label="Fechar diagrama do cabo" onClick={onClose}><X size={17} /> Fechar</button>
      </div>
    </header>

    <div className="cable-diagram-body">
      <p className="inv-muted">As pontas do traçado e as portas ópticas são cadastros separados.</p>
      {showSangria && onSangria && <SangriaPanel data={data} cable={cable} onDone={onSangria} onCancel={()=>setShowSangria(false)} />}

      <div className="cable-endpoints" aria-label="Pontas cadastradas do cabo">
        <div><small>Ponta A · origem do traçado</small><strong>{reference('origin')}</strong></div>
        <span className="cable-end-line" aria-hidden="true" />
        <div><small>Ponta Z · destino do traçado</small><strong>{reference('destination')}</strong></div>
      </div>
      <section className="cable-fusion-actions" aria-label="Fusões nas pontas do cabo">
        <strong>Fusões nas pontas do cabo</strong>
        <p className="inv-muted">Abra a CTO, caixa de emenda ou DIO/ODF da ponta A/Z para unir fibras. Se o cabo passa pela caixa intermediária, use Fazer sangria.</p>
        <div className="inv-actions">
          {(['origin', 'destination'] as const).map(end => {
            const enclosure = endpointBox(end);
            return enclosure && <button key={end} type="button" className="inv-primary" onClick={() => onBox(enclosure.id, fiber?.id)}>
              <GitFork size={16} /> Fusões na ponta {end === 'origin' ? 'A' : 'Z'} · {enclosure.code}
            </button>;
          })}
          {!endpointBox('origin') && !endpointBox('destination') && onEdit &&
            <button type="button" className="inv-secondary" onClick={() => onEdit('ends')}>Vincular cabo à caixa de emenda</button>}
        </div>
      </section>
      <div className="cable-diagram-grid">
        <section className="cable-diagram-fibers" aria-label="Tubos e fibras">
          <h2>Tubos e fibras</h2>
          {initSaved && count > 0 && <p className="inv-success" role="status">Fibras cadastradas: {count} FO.</p>}
          {groups.length > 0 && <div className="inv-actions cable-open-actions">
            <button className="inv-primary" type="button" onClick={() => setExpanded(new Set(groups.map(([tube]) => tube)))}>Abrir cabo</button>
            <button className="inv-secondary" type="button" onClick={() => setExpanded(new Set())}>Recolher tubos</button>
          </div>}
          {!count && <><p>Nenhuma fibra cadastrada para este cabo.</p>
            {onInitialized && onEdit ? <form className="inv-form" aria-label="Configurar fibras do cabo" onSubmit={initialize}>
              <h3>Configurar fibras do cabo</h3>
              <p className="inv-muted">Informe a estrutura real do cabo. O traçado, o código e as pontas existentes serão preservados.</p>
              <label>Quantidade de fibras (FO)<input type="number" min="1" max="864" step="1" required
                disabled={Boolean(template) || initBusy || initSaved || Boolean(cable.template_id)}
                value={template?.strand_count ?? strandInput} onChange={event => setStrandInput(event.target.value)} placeholder="Ex.: 12" /></label>
              {template ? <p>{template.name}{template.tube_count ? ` · ${template.tube_count} tubos` : ''}</p> :
                <label>Quantidade de tubos (se conhecida)<input type="number" min="1" max="864" step="1"
                  disabled={initBusy || initSaved || Boolean(cable.template_id)} value={tubeInput} onChange={event => setTubeInput(event.target.value)} placeholder="Ex.: 2" /></label>}
              {cable.template_id && !template && <p role="alert">O modelo vinculado não está disponível no catálogo. Confira o cadastro do modelo.</p>}
              <button type="submit" className="inv-primary" disabled={initBusy || initSaved || Boolean(cable.template_id && !template)}>
                {initBusy ? 'Cadastrando…' : 'Cadastrar e abrir fibras'}</button>
              {initSaved && <p role="status">Fibras cadastradas. Se ainda não aparecerem, feche e reabra após atualizar o inventário.</p>}
              {initError && <p role="alert" className="inv-error">{initError}</p>}
            </form> : <p className="inv-muted">Peça a um administrador para cadastrar a capacidade deste cabo.</p>}
          </>}
          {groups.map(([tube, group]) => {
            const open = expanded.has(tube);
            const label = tube ? `Tubo ${tube}` : 'Fibras sem tubo cadastrado';
            return <section key={tube} className="cable-tube" style={{ borderInlineStartColor: group.mark.color }}>
              <button type="button" className="cable-tube-toggle" aria-expanded={open} aria-controls={`cable-diagram-tube-${tube}`}
                onClick={() => setExpanded(current => {
                  const next = new Set(current);
                  if (next.has(tube)) next.delete(tube); else next.add(tube);
                  return next;
                })}>
                <span><FiberSwatch {...group.mark} /> {label}{group.mark.mark && ` · ${group.mark.mark}`}</span>
                <small>{group.fibers.length} FO {open ? '−' : '+'}</small>
              </button>
              <ul id={`cable-diagram-tube-${tube}`} className="cable-diagram-strands" hidden={!open}>
                {open && group.fibers.map(item => {
                  const status = fiberStatus(item, occupied);
                  return <li key={item.id}><button type="button" aria-pressed={item.id === fiberId} onClick={() => select(item)}>
                    <span><FiberSwatch {...item} /> Fibra {item.strand}</span>
                    <small>{[item.tube ? `Pos. ${item.position}` : '', item.mark].filter(Boolean).join(' · ')}</small>
                    <small className="fiber-status" data-status={status}>{fiberStatuses[status]}</small>
                  </button></li>;
                })}
              </ul>
            </section>;
          })}
        </section>

        <section className="cable-fiber-panel" aria-label="Detalhes da fibra">
          <h2>{fiber ? `Fibra ${fiber.strand}${fiber.tube ? ` · Tubo ${fiber.tube}` : ''}` : 'Selecione uma fibra'}</h2>
          {!fiber && <p>Veja as portas, as emendas e o percurso registrado no inventário.</p>}
          {fiber && <>
            <FiberPower data={data} fiberId={fiber.id} />
            {!segment && <p>Sem conexão óptica registrada para esta fibra.</p>}
            <div className="cable-fiber-ends" style={{ '--strand-color': fiber.color ?? '#729bb3' } as CSSProperties}>
              {(['upstream', 'downstream'] as const).map(direction => {
                const up = direction === 'upstream';
                const port = segment && index.ports.get(up ? segment.upstream_port_id : segment.downstream_port_id);
                const links = port ? (up ? index.before : index.after).get(port.id) ?? [] : [];
                const linkedPanel = port && data.assets.find(asset => asset.id === port.asset_id &&
                  (asset.kind === 'dio' || asset.kind === 'odf'));
                const box = index.boxFor(port || undefined)
                  || canOpenFusion(linkedPanel || undefined)
                  || (!segment && endpointBox(up ? 'origin' : 'destination'));
                return <article key={direction}>
                  <div className="strand-end" data-direction={direction} aria-hidden="true"><i /></div>
                  <small>{up ? 'Montante · lado da origem' : 'Jusante · lado do destino'}</small>
                  <strong>{segment ? index.description(port || undefined) : 'Sem porta vinculada'}</strong>
                  {links.length > 0 && <ul>{links.map(link => <li key={link.id}>
                    {index.connectionLabel(link, direction)} → {index.description(index.ports.get(up ? link.upstream_port_id : link.downstream_port_id))}
                  </li>)}</ul>}
                  {box && <button className="inv-secondary" type="button" onClick={() => onBox(box.id, fiber.id)}>
                    <GitFork size={15} /> Abrir editor · {box.code}
                  </button>}
                </article>;
              })}
            </div>
            {segment && <div className="inv-actions">
              <button className="inv-primary" type="button" onClick={() => setTracing(true)}><Route size={16} /> Rastrear fibra</button>
            </div>}
          </>}
          {path && <section ref={routePanel} className="cable-trace" aria-label="Caminho registrado">
            <h3>Caminho registrado</h3>
            <RouteOpticalPower key={path.segment.id} data={data} seedPortId={path.segment.downstream_port_id}
              portIds={[path.segment.upstream_port_id, ...visibleDirections.flatMap(direction => [...path[direction].ids])]}
              edgeIds={[path.segment.id, ...visibleDirections.flatMap(direction => path[direction].steps.map(step => step.link.id))]} />
            <p className="inv-muted">Usa as conexões salvas, não mede sinal. Uma lacuna indica falta de vínculo no cadastro, não rompimento.</p>
            <div className="inv-actions cable-trace-controls">
              <label>Sentido do rastreio<select aria-label="Sentido do rastreio" value={scope} onChange={event => setScope(event.target.value as TraceScope)}>
                {Object.entries(traceScopes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
              <button className="inv-secondary" type="button" onClick={() => onMap(index.geometry(cable, path, scope), scope === 'upstream' ? undefined : index.knownDownstream(path.downstream.ids))}>
                <Crosshair size={16} /> Mostrar caminho no mapa
              </button>
              <label className="optical-cable-animation">
                <input type="checkbox" checked={animateTrace && hasDocumentedSteps} disabled={!hasDocumentedSteps}
                  onChange={event => setAnimateTrace(event.target.checked)} /> Animar continuidade cadastrada
              </label>
            </div>
            {scope !== 'upstream' && <TraceDownstream index={index} ports={path.downstream.ids} />}
            <ManualTraceOtdr key={path.segment.id} index={index}
              origins={[path.segment.upstream_port_id, path.segment.downstream_port_id]} onMap={onMap} />
            {visibleDirections.map(direction => <section key={direction}>
              <h4>{direction === 'upstream' ? 'Em direção à OLT' : 'Em direção às saídas e ONUs'}</h4>
              {path[direction].ends.length > 1 && <p className="inv-muted">{path[direction].ends.length} pontos finais neste sentido.</p>}
              <ul>
                {path[direction].steps.map(({ from, to, link }) => <li key={link.id}
                  data-continuity={animateTrace && index.ports.has(from) && index.ports.has(to) ? 'documented' : undefined}>
                  {index.description(index.ports.get(from))} → <em>{index.connectionLabel(link, direction)}</em> → {index.description(index.ports.get(to))}
                </li>)}
                {path[direction].ends.map(({ id, reason, outcome }) => <li key={id} data-outcome={outcome}>
                  <strong>{reason}:</strong> {index.description(index.ports.get(id))}
                </li>)}
              </ul>
            </section>)}
          </section>}
        </section>
      </div>
      <footer><button type="button" className="inv-secondary" onClick={onClose}><ArrowLeft size={16} /> Voltar</button></footer>
    </div>
  </dialog>;
}

function TraceDownstream({ index, ports }: { index: ReturnType<typeof indexCableTrace>; ports: ReadonlySet<number> }) {
  const { ctos, customers } = index.knownDownstream(ports);
  return <details>
    <summary>{ctos.length} CTO(s) e {customers.length} cliente(s) conhecidos a jusante</summary>
    <p className="inv-muted">Só vínculos cadastrados. A seleção não indica que o cliente está fora e não exibe sua localização no mapa.</p>
    <ul aria-label="CTOs conhecidas">{ctos.map(cto => <li key={cto.id}>{cto.code}</li>)}</ul>
    <ul aria-label="Clientes conhecidos">{customers.map(customer => <li key={customer.id}>{customer.name || customer.code}</li>)}</ul>
  </details>;
}
