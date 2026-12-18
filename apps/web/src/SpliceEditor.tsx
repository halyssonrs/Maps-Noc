import { propagateOptical } from './opticalPropagation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Background, Controls, Handle, MiniMap, Panel, Position, ReactFlow, useReactFlow, useUpdateNodeInternals, type Connection, type NodeProps, type XYPosition,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowLeft, FileText, Pencil, Plus, Redo2, Save, Undo2 } from 'lucide-react';
import { CtoSchematic } from './CtoSchematic';
import { FiberSwatch } from './CableInterior';
import { fiberStatuses } from './cableLayout';
import { requestInventory, portLabel, type Asset, type EquipmentTemplate, type Inventory, type SplitterProfile, type TraceStep } from './inventory';
import { SpliceInspection } from './SpliceInspection';
import { diagramFiberIndex, opticalLayoutLimit, opticalTerminal, organizeOpticalNodes } from './opticalDiagramView';
import './opticalDiagramView.css';
import { LocalFiberSummary } from './LocalFiberSummary';
import { handleId, isDioFusionPanel, spliceDiagram, type Action, type BoxNode, type Draft, type End, type Side } from './spliceDiagram';

interface Layout { revision: string; positions: Draft['positions'] }
interface Path {
  complete: boolean; steps: TraceStep[];
  estimate: null | { rx_dbm: number; loss_db: number; margin_db: number; tx_dbm: number; wavelength_nm: number; uses_defaults: boolean };
}
const empty: Draft = { actions: [], positions: {} };
type Changes = { past: Draft[]; current: Draft; future: Draft[] };
const initialChanges = { past: [], current: empty, future: [] } satisfies Changes;

function OpticalNode({ id, data, selected }: NodeProps<BoxNode>) {
  const isCable = data.category === 'cable';
  const update = useUpdateNodeInternals();
  const [opened, setOpened] = useState(() => new Set<number>([0]));
  const forcedOpen = (group: BoxNode['data']['groups'][number]) => group.terminals.some(terminal =>
    (terminal.end.kind === 'fiber' && terminal.end.fiber_id === data.focusFiberId) ||
    data.spotlightTerminals?.has(opticalTerminal(handleId(terminal.end, 'source'))) ||
    terminal.sides.some(side => data.openTerminals?.includes(handleId(terminal.end, side))));
  const signature = data.groups.map((group, index) => !isCable || opened.has(index) || forcedOpen(group) ? '1' : '0').join('');
  useEffect(() => { update(id); }, [id, signature, update]);
  function toggle(index: number) {
    setOpened(current => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index); else next.add(index);
      return next;
    });
  }
  return <article className="splice-node" data-category={data.category} data-selected={selected} data-spotlight={data.spotlight}>
    <header className="splice-node-title"><strong>{data.label}</strong><small>{data.detail}</small></header>
    {isCable && <div className="splice-open-cable nodrag nopan">
      <button type="button" onClick={() => data.groups.length ? setOpened(new Set(data.groups.map((_, index) => index))) : data.onInitialize?.()} disabled={!data.groups.length && !data.onInitialize}>Abrir cabo</button>
      <button type="button" disabled={!data.groups.length} onClick={() => setOpened(new Set())}>Recolher</button>
    </div>}
    {isCable && !data.groups.length && <p className="splice-empty-cable">Cabo sem fibras cadastradas. {data.onInitialize ? 'Abra o cabo para informar a capacidade.' : 'Salve ou desfaça o rascunho antes de configurar.'}</p>}
    <div className="splice-terminals">{data.groups.map((group, index) => {
      const open = !isCable || opened.has(index) || forcedOpen(group);
      const locked = isCable && forcedOpen(group);
      return <section key={index}>
        {group.title && (isCable ? <button className="splice-group-toggle nodrag nopan" type="button" aria-expanded={open}
          disabled={locked} onClick={() => toggle(index)}><FiberSwatch {...group.mark} />{group.title}
          <small>{group.terminals.length} FO {locked ? '· ligada/selecionada' : open ? '−' : '+'}</small></button> :
          <h4><FiberSwatch {...group.mark} />{group.title}{group.mark?.mark && ` · ${group.mark.mark}`}</h4>)}
        {open && group.terminals.map(terminal => <div className="splice-terminal" data-focused={(terminal.end.kind === 'fiber' && terminal.end.fiber_id === data.focusFiberId) ||
          data.spotlightTerminals?.has(opticalTerminal(handleId(terminal.end, 'source')))}
          data-route-gap={data.spotlightGaps?.has(opticalTerminal(handleId(terminal.end, 'source')))}
          key={handleId(terminal.end, 'source')}>
          {terminal.sides.map(side => <Handle key={side} id={handleId(terminal.end, side)} type={side}
            position={side === 'source' ? Position.Right : Position.Left}
            isConnectable={terminal.status !== 'reserved' && terminal.status !== 'maintenance'}
            style={{ backgroundColor: terminal.color }} title={`${side === 'source' ? 'Origem' : 'Destino'} · ${terminal.label}`} />)}
          {terminal.end.kind === 'fiber' && data.onFocusFiber ? <button type="button" className="splice-fiber-focus nodrag nopan"
            aria-pressed={data.spotlightFiberId === terminal.end.fiber_id}
            aria-label={`Destacar ${data.label} · ${group.title?.startsWith('Tubo ') ? group.title : 'Tubo não cadastrado'} · ${terminal.label}`}
            onClick={event => {
              event.stopPropagation();
              if (terminal.end.kind === 'fiber') data.onFocusFiber?.(terminal.end.fiber_id);
            }}><FiberSwatch {...terminal} />{terminal.label}</button> : <span><FiberSwatch {...terminal} />{terminal.label}</span>}
          {terminal.status && <small className="fiber-status" data-status={terminal.status} title={terminal.note}>{fiberStatuses[terminal.status]}</small>}
          {isCable && data.onSelectTerminal && terminal.sides.map(side => <button key={side} className="splice-fiber-select nodrag nopan" type="button"
            aria-label={`${data.label} · ${terminal.label} · ${side === 'source' ? 'Origem' : 'Destino'}`}
            disabled={terminal.status === 'reserved' || terminal.status === 'maintenance' || data.openTerminals?.includes(handleId(terminal.end, side))}
            onClick={() => data.onSelectTerminal?.(side, handleId(terminal.end, side))}>{side === 'source' ? 'A' : 'Z'}</button>)}
        </div>)}
      </section>;
    })}</div>
  </article>;
}

const nodeTypes = { optical: OpticalNode };

function FitDiagram({ nodes, heights, preview }: { nodes: BoxNode[]; heights: Record<string, number>; preview: boolean }) {
  const { fitBounds, viewportInitialized } = useReactFlow();
  const measured = nodes.filter(node => heights[node.id] != null).length;
  function fit() {
    if (!nodes.length) return;
    const left = Math.min(...nodes.map(node => node.position.x));
    const top = Math.min(...nodes.map(node => node.position.y));
    const right = Math.max(...nodes.map(node => node.position.x + 252));
    const bottom = Math.max(...nodes.map(node => node.position.y + (heights[node.id] ?? 160)));
    void fitBounds({ x: left, y: top, width: right - left, height: bottom - top }, { padding: .16 });
  }
  // Do not refit while the operator moves nodes or opens individual tubes.
  useEffect(() => {
    if (viewportInitialized && nodes.length && measured === nodes.length) fit();
  }, [nodes.length, measured, viewportInitialized, preview]);
  return <Panel position="top-right"><button type="button" className="inv-secondary" onClick={fit}>Enquadrar diagrama</button></Panel>;
}

function SplitterForm({ component, templates, draftTemplate, onSave, onCancel }: {
  component?: BoxNode['data']; templates: EquipmentTemplate[]; draftTemplate?: number;
  onSave: (name: string, code: string, profile: SplitterProfile, templateId?: number) => void;
  onCancel: () => void;
}) {
  const saved = component?.profile;
  const [templateId, setTemplateId] = useState(draftTemplate ?? 0);
  const [manualMode, setMode] = useState<SplitterProfile['mode']>(saved?.mode ?? 'balanced');
  const [error, setError] = useState('');
  const template = templates.find(item => item.id === templateId);
  const spec = template?.splitter_catalog;
  const mode = spec ? (spec.shares.length ? 'unbalanced' : 'balanced') : manualMode;
  const legacyOutputs = component?.groups.flatMap(group => group.terminals).filter(port => port.sides.includes('source')).length;
  const count = saved?.outputs ?? legacyOutputs ?? 2;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const outputs = spec?.outputs ?? (component?.asset ? count : Number(fields.get('outputs')));
    const shares = spec?.shares ?? (mode === 'balanced' ? [] :
      String(fields.get('shares')).trim().split(/[;\s]+/).filter(Boolean).map(value => Number(value.replace(',', '.'))));
    if (mode !== 'balanced' && (shares.length !== outputs || shares.some(value => !(value > 0 && value < 100)) ||
      Math.abs(shares.reduce((sum, value) => sum + value, 0) - 100) > 0.001)) {
      setError('Informe uma porcentagem positiva por saída, com soma de 100%.'); return;
    }
    if (mode === 'unbalanced' && new Set(shares).size < 2) {
      setError('Um splitter desbalanceado precisa de parcelas diferentes.'); return;
    }
    const loss = String(fields.get('loss') ?? '').trim();
    const insertionText = String(fields.get('insertion') ?? '').trim();
    const insertion = insertionText ? insertionText.split(';').map(value => {
      const entry = value.trim();
      return entry === '' || entry === '-' ? null : Number(entry.replace(',', '.'));
    }) : null;
    if (insertion && (insertion.length !== outputs || insertion.some(value => value !== null && (!Number.isFinite(value) || value < 0 || value > 60))
      || insertion.reduce<number>((total, value, index) => total + (value === null ? (mode === 'balanced' ? 1 / outputs : shares[index] / 100) * 10 ** (-(loss === '' ? .5 : Number(loss)) / 10) : 10 ** (-value / 10)), 0) > 1.001)) {
      setError('Informe uma perda de inserção válida por saída (0–60 dB, separadas por ;). Use - para desconhecida; a potência total não pode exceder a entrada.'); return;
    }
    onSave(String(fields.get('name')).trim(), String(fields.get('code') ?? '').trim(),
      { mode, outputs, shares, excess_db: loss === '' ? null : Number(loss), ...(insertion && { insertion_db: insertion }) }, templateId || undefined);
  }
  return <form className="inv-form" aria-label={component ? 'Editar splitter' : 'Adicionar splitter'} onSubmit={submit}>
    <h3>{component ? 'Editar splitter' : 'Adicionar splitter'}</h3>
    {!component && <>
      <label>Modelo de splitter do catálogo<select value={templateId} onChange={event => {
        setTemplateId(Number(event.target.value)); setError('');
      }}>
        <option value={0}>Cadastro manual</option>
        {templates.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
      </select></label>
      <label>Código do splitter<input name="code" maxLength={80} required /></label>
    </>}
    <label>Nome do splitter<input name="name" maxLength={180} defaultValue={component?.label} required /></label>
    {spec ? <p>{template?.name} · 1 entrada e {spec.outputs} saídas</p> : <>
      <label>Divisão<select value={mode} onChange={event => setMode(event.target.value as SplitterProfile['mode'])}>
        <option value="balanced">Balanceada</option><option value="unbalanced">Desbalanceada</option><option value="custom">Personalizada</option>
      </select></label>
      {component?.asset ? <p>{count} saídas cadastradas</p> :
        <label>{mode === 'custom' ? 'Saídas' : 'Razão'}
          {mode === 'balanced' ? <select name="outputs" defaultValue={count}>
            {[...new Set([2, 3, 4, 5, 6, 7, 8, 9, 12, 16, 24, 32, 48, 64, 128, count])].sort((a, b) => a - b)
              .map(value => <option key={value} value={value}>1:{value}</option>)}
          </select> : <input name="outputs" type="number" defaultValue={count} min={2} max={128} required />}
        </label>}
      {mode !== 'balanced' && <label>Porcentagem por saída<textarea name="shares" defaultValue={saved?.mode !== 'balanced' ? saved?.shares.join('; ') : undefined} placeholder="20; 80" required /></label>}
    </>}
    <label>Perda excedente (dB)<input name="loss" type="number" min={0} max={20} step="any"
      key={templateId} defaultValue={saved ? (saved.excess_db ?? '') : spec ? '' : 0.5}
      placeholder="Não informada" /></label>
    <label>Perda total de inserção por saída (dB, opcional)
      <textarea name="insertion" defaultValue={saved?.insertion_db?.map(value => value ?? '-').join('; ') ?? ''}
        placeholder="Ex.: 10,8; 0,8" />
      <small>Na ordem OUT-1, OUT-2… Separe por ; e use - para valores desconhecidos. Substitui a perda teórica + excedente naquela saída.</small>
    </label>
    {error && <p role="alert" className="inv-error">{error}</p>}
    <div className="inv-actions"><button className="inv-primary" type="submit">Aplicar ao rascunho</button>
      <button type="button" className="inv-secondary" onClick={onCancel}>Cancelar</button></div>
  </form>;
}

export function SpliceEditor({ data, box, initialFiberId, initialView = 'editor', onClose, onReload, onRefreshSaved, onMap, onOpenCable, onTraceFiber }: {
  data: Inventory; box: Asset; initialView?: 'editor' | 'sheet'; initialFiberId?: number; onTraceFiber: (cableId: number, fiberId: number) => void; onOpenCable: (id: number, fiberId?: number) => void; onClose: () => void; onReload: () => Promise<void>; onRefreshSaved: () => Promise<Inventory>; onMap: (steps: TraceStep[]) => void;
}) {
  const dio = isDioFusionPanel(box);
  const [view, setView] = useState(dio ? 'editor' : initialView);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [history, setHistory] = useState<Changes>(initialChanges);
  const [drag, setDrag] = useState<Record<string, XYPosition>>({});
  const [previewPositions, setPreviewPositions] = useState<Record<string, XYPosition> | null>(null);
  const [minimap, setMinimap] = useState(true);
  const [spotlightFiber, setSpotlightFiber] = useState<number | undefined>(initialFiberId);
  const [animateContinuity, setAnimateContinuity] = useState(false);
  const [nodeHeights, setNodeHeights] = useState<Record<string, number>>({});
  const [nodeId, setNodeId] = useState<string | undefined>(() => {
    const fiber = data.fibers.find(item => item.id === initialFiberId);
    return fiber ? `c:${fiber.cable_id}` : undefined;
  });
  const [edit, setEdit] = useState<'new' | 'selected' | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string>();
  const [confirm, setConfirm] = useState<'component' | 'edge' | null>(null);
  const [pendingConnection, setPendingConnection] = useState<Connection | null>(null);
  const [trace, setTrace] = useState<Path | null>(null);
  const [tracePort, setTracePort] = useState('');
  const savedPower = useMemo(() => propagateOptical(data), [data]);
  const tracedPower = savedPower.levels.get(Number(tracePort));
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const guided = useRef<HTMLDetailsElement>(null);
  const pendingForm = useRef<HTMLFormElement>(null);
  const [saving, setSaving] = useState(false);
  const [savedPending, setSavedPending] = useState<{ layout: Layout; draft: Draft } | null>(null);
  const busy = saving || savedPending != null;
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const base = `/splice-editor/${box.id}`;
  const dirty = history.past.length > 0;
  const diagram = useMemo(() => spliceDiagram(data, box, history.current), [data, box, history.current]);
  const savedDiagram = useMemo(() => dirty ? spliceDiagram(data, box, empty) : diagram, [data, box, dirty, diagram]);
  const localFiberIndex = useMemo(() => diagramFiberIndex(diagram, data,
    new Set(history.current.actions.flatMap(action => action.op === 'remove' ? [action.edge_id] : []))),
  [diagram, data, history.current.actions]);
  const spotlight = useMemo(() => localFiberIndex.trace(spotlightFiber), [localFiberIndex, spotlightFiber]);
  const focusedPath = spotlightFiber !== undefined && localFiberIndex.fibers.has(spotlightFiber);
  function focusFiber(id?: number) {
    setSpotlightFiber(id);
    setAnimateContinuity(false);
  }
  const occupied = useMemo(() => new Set(diagram.edges.flatMap(edge =>
    [edge.sourceHandle, edge.targetHandle].filter((key): key is string => Boolean(key)))), [diagram.edges]);
  const active = diagram.nodes.find(node => node.id === nodeId)?.data;
  const splitterTemplates = useMemo(() => data.equipment_templates.filter(item => item.splitter_catalog?.inputs === 1), [data.equipment_templates]);
  const activeDraft = history.current.actions.find(action => action.op === 'add' && action.client_id === active?.draftId);
  const activeSplitterInputs = active?.groups.flatMap(group => group.terminals).filter(port => port.sides.includes('target')).length;
  const activeCable = active?.category === 'cable' ? data.cables.find(cable => nodeId === `c:${cable.id}`) : undefined;
  const focusedFiber = data.fibers.find(fiber => fiber.id === spotlightFiber);
  const activeFiber = focusedFiber?.cable_id === activeCable?.id ? focusedFiber : undefined;
  const selectedRemotes = new Set([box.id, ...data.assets.filter(asset => asset.mount_id === box.id).map(asset => asset.id)]);
  const outputPorts = data.ports.filter(port => selectedRemotes.has(port.asset_id) && port.direction === 'out' && port.kind === 'optical');

  useEffect(() => {
    const controller = new AbortController();
    onReload().then(() => requestInventory<Layout>(base, { signal: controller.signal })).then(result => {
      setLayout(result); setHistory({ ...initialChanges, current: { ...empty, positions: result.positions } });
    }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [base, onReload]);

  useEffect(() => { if (pendingConnection) pendingForm.current?.scrollIntoView({ block: 'nearest' }); }, [pendingConnection]);

  function change(next: Draft) {
    setPreviewPositions(null);
    setHistory(previous => ({ past: [...previous.past, previous.current], current: next, future: [] }));
    setMessage('');
  }

  function undo() {
    setPreviewPositions(null);
    setHistory(previous => previous.past.length ? { past: previous.past.slice(0, -1), current: previous.past.at(-1)!,
      future: [previous.current, ...previous.future] } : previous);
    setConfirm(null); setSelectedEdge(undefined); setPendingConnection(null);
  }

  function redo() {
    setPreviewPositions(null);
    setHistory(previous => previous.future.length ? { past: [...previous.past, previous.current], current: previous.future[0],
      future: previous.future.slice(1) } : previous);
    setConfirm(null); setPendingConnection(null);
  }

  async function confirmSaved(result: Layout, draft: Draft) {
    try {
      const snapshot = await onRefreshSaved();
      const returnedBox = snapshot.assets.find(asset => asset.id === box.id);
      if (!returnedBox) throw new Error('O equipamento não aparece no inventário atualizado.');
      const persisted = spliceDiagram(snapshot, returnedBox, { ...empty, positions: result.positions });
      const fusions = new Set(persisted.edges.filter(edge => edge.data?.label === 'Fusão')
        .map(edge => edge.data?.fusionFibers?.join(':')));
      if (draft.actions.some(action => action.op === 'connect' && action.source.kind === 'fiber' && action.target.kind === 'fiber' &&
        !fusions.has(`${action.source.fiber_id}:${action.target.fiber_id}`))) {
        throw new Error('A fusão ainda não apareceu no inventário atualizado.');
      }
      setLayout(result); setHistory({ ...initialChanges, current: { ...empty, positions: result.positions } });
      setSavedPending(null); setNodeId(undefined); setSelectedEdge(undefined); setTrace(null); setError(''); setMessage('Diagrama salvo.');
    } catch {
      setError('O servidor aceitou o salvamento, mas a tela ainda não confirmou as ligações. Tente atualizar o diagrama sem salvar novamente.');
    }
  }

  async function save() {
    if (!layout || previewPositions || busy) return;
    setSaving(true); setError('');
    try {
      const draft = history.current;
      const result = await requestInventory<Layout>(base, { method: 'POST', body: JSON.stringify({ revision: layout.revision,
        actions: draft.actions, positions: draft.positions }) });
      setSavedPending({ layout: result, draft });
      await confirmSaved(result, draft);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Falha ao salvar o diagrama.'); }
    finally { setSaving(false); }
  }

  async function retrySaved() {
    if (!savedPending || saving) return;
    setSaving(true); setError('');
    try { await confirmSaved(savedPending.layout, savedPending.draft); }
    finally { setSaving(false); }
  }

  function connectionProblem(connection: Partial<Pick<Connection, 'sourceHandle' | 'targetHandle'>>) {
    const { sourceHandle, targetHandle } = connection;
    if (!sourceHandle || !targetHandle) return 'Selecione as duas pontas.';
    const from = diagram.handles.get(sourceHandle);
    const to = diagram.handles.get(targetHandle);
    const source = from?.terminal, target = to?.terminal;
    if (!source || !target) return 'Um dos terminais não está mais disponível neste diagrama.';
    if (occupied.has(sourceHandle) || occupied.has(targetHandle)) return 'Um dos terminais selecionados já está ocupado.';
    if ([source, target].some(item => item.status === 'reserved' || item.status === 'maintenance')) {
      return 'Uma das fibras está reservada ou em manutenção.';
    }
    if (handleId(source.end, 'source') === handleId(target.end, 'source')) return 'Selecione duas pontas diferentes.';
    if (source.end.kind !== 'fiber' && target.end.kind !== 'fiber' &&
        (source.direction !== (from?.nodeId === 'box' ? 'in' : 'out') || target.direction !== (to?.nodeId === 'box' ? 'out' : 'in'))) {
      return 'As direções das portas não são compatíveis.';
    }
    if (source.end.kind === 'fiber' && target.end.kind === 'fiber' && from?.nodeId === to?.nodeId) {
      return 'Para registrar uma fusão, selecione fibras de cabos diferentes.';
    }
    if (diagram.createsCycle(sourceHandle, targetHandle)) return 'A ligação criaria um ciclo no caminho óptico.';
    return null;
  }

  function isValid(connection: Partial<Pick<Connection, 'sourceHandle' | 'targetHandle'>>) {
    return Boolean(layout && !busy && !previewPositions && !connectionProblem(connection));
  }

  function selectTerminal(side: Side, key: string) {
    if (side === 'source') setStart(key);
    else setEnd(key);
    setPendingConnection(null);
    const details = guided.current;
    if (details) {
      details.open = true;
      if (side === 'source' ? end : start) details.scrollIntoView({ block: 'nearest' });
    }
  }

  function selectEdge(id: string) {
    setSelectedEdge(id); setNodeId(undefined); setConfirm(null); setEdit(null);
  }

  function completeConnection(connection: Connection, remotes?: FormData) {
    if (!isValid(connection)) return;
    const endpoints = [connection.sourceHandle, connection.targetHandle].map((id, index) => {
      const entry = id ? diagram.handles.get(id)?.terminal.end : undefined;
      if (entry?.kind === 'fiber' && !diagram.fiberLinks.has(entry.fiber_id)) {
        const picked = remotes?.get(`remote-${index}`);
        return { ...entry, ...(picked === 'pending' ? { remote_pending: true } : { remote_port_id: Number(picked) || undefined }) };
      }
      return entry;
    });
    const [source, target] = endpoints;
    if (!source || !target) return;
    if (remotes && endpoints.some((entry, index) => entry?.kind === 'fiber' && entry.remote_port_id &&
      remoteOccupied(entry.remote_port_id, index))) {
      setError('A porta remota selecionada já está ocupada.'); return;
    }
    if (endpoints.some(entry => entry?.kind === 'fiber' && !diagram.fiberLinks.has(entry.fiber_id) && !entry.remote_port_id && !entry.remote_pending)) {
      setPendingConnection(connection); return;
    }
    change({ ...history.current, actions: [...history.current.actions, { op: 'connect', source, target }] });
    setError(''); setPendingConnection(null); setStart(''); setEnd('');
  }

  function remoteOccupied(portId: number, index: number) {
    const removed = new Set(history.current.actions.flatMap(action => action.op === 'remove' ? [action.edge_id] : []));
    if (data.links.some(link => !removed.has(link.id) && (link.secondary_dio_port_id === portId || (index === 0
      ? link.kind !== 'split' && link.upstream_port_id === portId : link.downstream_port_id === portId)))) return true;
    return history.current.actions.some(action => {
      if (action.op !== 'connect') return false;
      const end = index === 0 ? action.source : action.target;
      return end.kind === 'fiber' && end.remote_port_id === portId;
    });
  }

  function removeSelection() {
    const current = history.current;
    if (confirm === 'edge' && selectedEdge) {
      const [type, id] = selectedEdge.split(':');
      const actions = type === 'draft' ? current.actions.filter((_, index) => index !== Number(id)) :
        [...current.actions, { op: 'remove' as const, edge_id: Number(id) }];
      change({ ...current, actions });
      setSelectedEdge(undefined);
    } else if (confirm === 'component' && active && nodeId) {
      const positions = { ...current.positions };
      delete positions[nodeId];
      const draftId = active.draftId;
      if (draftId) {
        const actions = current.actions.filter(action => !(action.op === 'add' && action.client_id === draftId) &&
          !(action.op === 'connect' && [action.source, action.target].some(end => end.kind === 'draft' && end.client_id === draftId)));
        change({ positions, actions });
      } else if (active.asset) {
        change({ positions, actions: [...current.actions, { op: 'archive', asset_id: active.asset.id }] });
      }
      setNodeId(undefined);
    }
    setConfirm(null);
  }

  async function calculatePath(id: string) {
    setTracePort(id); setTrace(null); setError('');
    if (!id) return;
    try { setTrace(await requestInventory<Path>(`${base}/path/${id}`)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Falha ao rastrear a saída.'); }
  }

  const selectedOptions = [...diagram.handles.entries()];
  const canRemoveEdge = selectedEdge && (!dio || diagram.edges.some(edge => edge.id === selectedEdge && edge.data?.label === 'Fusão'));
  const optionLabel = (key: string) => {
    const value = diagram.handles.get(key);
    return `${diagram.nodes.find(node => node.id === value?.nodeId)?.data.label} · ${value?.terminal.label}`;
  };
  const problem = start && end ? connectionProblem({ sourceHandle: start, targetHandle: end }) : null;
  const isFusion = diagram.handles.get(start)?.terminal.end.kind === 'fiber' && diagram.handles.get(end)?.terminal.end.kind === 'fiber';
  const number = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const cableColumns = new Map<number, number>();
  const placedNodes = diagram.nodes.map(node => {
    if (node.data.category !== 'cable' || history.current.positions[node.id] || drag[node.id]) return node;
    const column = node.position.x;
    let y = cableColumns.get(column) ?? 0;
    const height = nodeHeights[node.id] ?? (110 + node.data.groups.length * 32 + (node.data.groups[0]?.terminals.length ?? 0) * 30);
    const fixed = diagram.nodes.filter(other => other.id !== node.id && other.data.category === 'cable' &&
      history.current.positions[other.id] && Math.abs(other.position.x - column) < 260).sort((a,b) => a.position.y - b.position.y);
    for (const other of fixed) {
      const bottom = other.position.y + (nodeHeights[other.id] ?? 440) + 30;
      if (y + height + 30 > other.position.y && y < bottom) y = bottom;
    }
    cableColumns.set(column, y + height + 30);
    return { ...node, position: { x: column, y } };
  });

  return <section className="splice-workspace" aria-label="Editor visual de fusões ópticas">
    <header className="splice-header">
      <button type="button" className="inv-secondary" disabled={saving} onClick={() => { if (savedPending || !dirty || window.confirm('Descartar alterações do rascunho?')) onClose(); }}><ArrowLeft size={17} /> {dio ? 'Voltar ao POP' : 'Voltar ao mapa'}</button>
      <div><h1>{box.code} · {dio ? 'Fusões entre cabos' : view === 'sheet' ? 'Esquema técnico' : 'Editor de fusões'}</h1><p>{box.name}</p></div>
      <div className="inv-actions">
        {!dio && <><button type="button" className={view === 'sheet' ? 'inv-primary' : 'inv-secondary'} aria-pressed={view === 'sheet'}
          onClick={() => setView('sheet')}><FileText size={16} /> Esquema técnico</button>
        <button type="button" className={view === 'editor' ? 'inv-primary' : 'inv-secondary'} aria-pressed={view === 'editor'}
          onClick={() => setView('editor')}><Pencil size={16} /> Editar fusões</button></>}
        {view === 'editor' && <>
        <button type="button" className="inv-secondary" disabled={!layout || busy || Boolean(previewPositions) ||
            !diagram.nodes.length || diagram.nodes.length > opticalLayoutLimit}
          onClick={() => {
            const positions = organizeOpticalNodes(diagram.nodes, nodeHeights);
            if (Object.values(positions).some(({ x, y }) => x > 100_000 || y > 100_000)) {
              setError('O diagrama excede a área de organização. Recolha os tubos e tente novamente.');
              return;
            }
            setError(''); setDrag({}); setPreviewPositions(positions);
          }}>
          Prévia de organização
        </button>
        {!dio && <button type="button" className="inv-secondary" disabled={!layout || busy} onClick={() => { setEdit('new'); setConfirm(null); }}><Plus size={16} /> Splitter</button>}
        <button type="button" className="inv-secondary" disabled={!history.past.length || busy} onClick={undo}><Undo2 size={16} /> Desfazer</button>
        <button type="button" className="inv-secondary" disabled={!history.future.length || busy} onClick={redo}><Redo2 size={16} /> Refazer</button>
        <button type="button" className="inv-primary" disabled={!dirty || busy || !layout || Boolean(previewPositions)} onClick={() => void save()}><Save size={16} /> Salvar diagrama</button>
        </>}
      </div>
    </header>
    {view === 'sheet' ? <CtoSchematic box={box} data={data} diagram={savedDiagram} dirty={dirty} fiberId={spotlightFiber} onFiber={focusFiber} onTraceFiber={onTraceFiber} /> :
    <div className="splice-layout">
      <div className="splice-canvas">
        {layout && <ReactFlow nodes={placedNodes.map(node => {
          const position = previewPositions?.[node.id] ?? drag[node.id];
          const focus = [end, start].map(key => diagram.handles.get(key)).find(entry => entry?.nodeId === node.id && entry.terminal.end.kind === 'fiber');
          const nextFocus = focus?.terminal.end.kind === 'fiber' ? focus.terminal.end.fiber_id :
            node.id === `c:${focusedFiber?.cable_id}` ? spotlightFiber : undefined;
          // React Flow's MiniMap reads the controlled user-node dimensions,
          // rather than the measured internal position-only node. Keep the
          // documented visual width and actual measured height in that model.
          return { ...node, position: position ?? node.position,
            initialWidth: 252, initialHeight: nodeHeights[node.id] ?? 160,
            data: { ...node.data, focusFiberId: nextFocus, spotlightFiberId: focusedPath ? spotlightFiber : undefined, openTerminals: [...occupied],
              spotlight: focusedPath ? node.data.groups.some(group => group.terminals.some(terminal =>
                spotlight.terminals.has(opticalTerminal(handleId(terminal.end, 'source'))))) : undefined,
              spotlightTerminals: focusedPath ? spotlight.terminals : undefined,
              spotlightGaps: focusedPath ? spotlight.gaps : undefined,
              onFocusFiber: focusFiber,
              onSelectTerminal: layout && !busy && !previewPositions ? selectTerminal : undefined,
              onInitialize: layout && !busy && !dirty && !previewPositions && node.data.cableId != null ? () => onOpenCable(node.data.cableId!) : undefined } };
        })} edges={diagram.edges.map(edge => {
          const lit = focusedPath && spotlight.selected.has(edge.id);
          return focusedPath || edge.id === selectedEdge ? { ...edge,
            className: lit && animateContinuity ? 'optical-path-pulse' : undefined,
            style: { ...edge.style, strokeWidth: lit || edge.id === selectedEdge ? 4.5 : 2,
              opacity: focusedPath && !lit && edge.id !== selectedEdge ? .24 : 1 } } : edge;
        })}
          nodeTypes={nodeTypes} colorMode="dark" minZoom={0.06} maxZoom={1.4} nodesDraggable={!busy && !previewPositions} nodesConnectable={!busy && !previewPositions}
          deleteKeyCode={null} isValidConnection={isValid} onConnect={completeConnection}
          onNodeClick={(_, node) => { setNodeId(node.id); setSelectedEdge(undefined); setConfirm(null); setEdit(null); }}
          onEdgeClick={(_, edge) => selectEdge(edge.id)}
          onNodesChange={changes => {
            const moves = changes.flatMap(item => item.type === 'position' && item.position ? [[item.id, item.position] as const] : []);
            if (moves.length) setDrag(previous => ({ ...previous, ...Object.fromEntries(moves) }));
            const measured = changes.flatMap(item => item.type === 'dimensions' && item.dimensions ? [[item.id, item.dimensions.height] as const] : []);
            if (measured.length) setNodeHeights(previous => measured.every(([id, height]) => previous[id] === height)
              ? previous : { ...previous, ...Object.fromEntries(measured) });
          }} onNodeDragStop={(_, node) => {
            setDrag({}); change({ ...history.current, positions: { ...history.current.positions, [node.id]: node.position } });
          }}>
          <FitDiagram nodes={placedNodes.map(node => {
            const position = previewPositions?.[node.id] ?? drag[node.id];
            return position ? { ...node, position } : node;
          })} heights={nodeHeights} preview={Boolean(previewPositions)} /><Background gap={24} color="#283d4c" />
          <Controls showInteractive={false} />
          {minimap && <MiniMap pannable zoomable ariaLabel="Minimapa do diagrama óptico" className="optical-overview" bgColor="#142333" maskColor="rgba(5,14,24,.45)" maskStrokeColor="#a2dce8"
            nodeColor={node => node.id.startsWith('c:') ? '#897cc7' : node.id === 'box' ? '#61c7cf' : '#4e9799'} />}
        </ReactFlow>}
      </div>
      <aside className="splice-inspector inv-stack" aria-label="Controles do diagrama">
        {previewPositions && <section className="optical-preview-actions inv-stack" aria-label="Prévia de organização">
          <strong>Prévia: as posições salvas ainda não mudaram.</strong>
          <div className="inv-actions">
            <button type="button" className="inv-primary" onClick={() => change({ ...history.current, positions: previewPositions })}>
              Aplicar ao rascunho
            </button>
            <button type="button" className="inv-secondary" onClick={() => setPreviewPositions(null)}>Cancelar prévia</button>
          </div>
        </section>}
        {layout && <fieldset className="optical-view-controls inv-stack">
          <legend>Visualização do diagrama</legend>
          <label><input type="checkbox" checked={minimap} onChange={event => setMinimap(event.target.checked)} /> Mostrar minimapa</label>
          <label>Destacar caminho da fibra
            <select value={focusedPath ? spotlightFiber : ''} onChange={event => {
              focusFiber(event.target.value ? Number(event.target.value) : undefined);
            }}>
              <option value="">Sem destaque</option>
              {[...localFiberIndex.fibers].map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {focusedPath && <p role="status">{spotlight.selected.size ? `${spotlight.selected.size} ligação(ões) documentada(s) nesta caixa.` :
            'Nenhuma continuidade cadastrada aparece nesta caixa para a fibra selecionada.'}</p>}
          {focusedPath && spotlightFiber != null && <><LocalFiberSummary index={localFiberIndex} fiberId={spotlightFiber} trace={spotlight} />
            <button type="button" className="inv-secondary" disabled={dirty || busy} onClick={() => {
              const fiber = localFiberIndex.fibers.get(spotlightFiber);
              if (fiber) onTraceFiber(fiber.cableId, spotlightFiber);
            }}>Abrir rastreio desta fibra</button></>}
          <label><input type="checkbox" checked={animateContinuity} disabled={!focusedPath || !spotlight.selected.size}
            onChange={event => setAnimateContinuity(event.target.checked)} /> Animar continuidade cadastrada</label>
          <small>O destaque não mede potência, não verifica sinal e ignora conexões pendentes do rascunho.</small>
        </fieldset>}
        {!layout && !error && <p role="status">Carregando diagrama…</p>}
        {message && <p role="status" className="inv-success">{message}</p>}
        {error && <p role="alert" className="inv-error">{error}</p>}
        {savedPending && <button type="button" className="inv-secondary" disabled={saving} onClick={() => void retrySaved()}>
          {saving ? 'Confirmando ligações…' : 'Atualizar diagrama sem salvar de novo'}
        </button>}
        {edit && <SplitterForm key={edit === 'new' ? 'new' : nodeId} component={edit === 'selected' ? active : undefined} onCancel={() => setEdit(null)}
          templates={splitterTemplates} draftTemplate={edit === 'selected' && activeDraft?.op === 'add' ? activeDraft.template_id : undefined}
          onSave={(name, code, profile, template_id) => {
            if (edit === 'selected' && active?.asset) {
              change({ ...history.current, actions: [...history.current.actions, { op: 'edit', asset_id: active.asset.id, name, profile }] });
            } else if (edit === 'selected' && active?.draftId) {
              change({ ...history.current, actions: history.current.actions.map(action => action.op === 'add' && action.client_id === active.draftId ? { ...action, name, profile } : action) });
            } else {
              change({ ...history.current, actions: [...history.current.actions, { op: 'add', client_id: crypto.randomUUID(), code, name, profile, template_id }] });
            }
            setEdit(null);
          }} />}
        {activeCable && <div className="inv-record">
          <strong>{activeCable.code}{activeFiber ? ` · Fibra ${activeFiber.strand}` : ''}</strong>
          <button type="button" className="inv-secondary" disabled={dirty || busy} onClick={() => onOpenCable(activeCable.id, activeFiber?.id)}>
            Abrir diagrama do cabo
          </button>
          {dirty && <small>Salve ou desfaça o rascunho para abrir o cabo.</small>}
        </div>}
        {active?.category === 'component' && (active.draftId || active.asset?.kind === 'splitter') && !edit && <div className="inv-record">
          <strong>{active.label}</strong><div className="inv-actions">
            {activeSplitterInputs === 1 ? <button type="button" className="inv-secondary" disabled={busy} onClick={() => setEdit('selected')}>Editar splitter</button> :
              <small>Divisão automática disponível apenas para splitter com uma entrada.</small>}
            <button type="button" className="inv-danger" disabled={busy} onClick={() => setConfirm('component')}>Excluir splitter</button>
          </div>
        </div>}
        {canRemoveEdge && <button type="button" className="inv-danger" disabled={busy} onClick={() => setConfirm('edge')}>Excluir conexão selecionada</button>}
        {confirm && <div className="inv-record"><p>Remover {confirm === 'edge' ? 'a conexão selecionada' : 'o splitter'} do diagrama?</p>
          <div className="inv-actions"><button type="button" className="inv-danger" onClick={removeSelection}>Confirmar exclusão</button>
            <button type="button" className="inv-secondary" onClick={() => setConfirm(null)}>Cancelar</button></div>
        </div>}
        {dio && <p className="inv-record">Fusão direta na bandeja traseira. Cordões da frente e fibras já ligadas a pigtails são tratados no Painel do DIO.</p>}
        <details ref={guided} open={dio || undefined} className="inv-form splice-guided"><summary>{dio ? 'Selecionar duas fibras' : 'Selecionar terminais'}</summary>
          <p className="inv-muted">{dio ? 'Escolha uma fibra de chegada e outra de saída, de cabos diferentes.' : 'Escolha uma origem e um destino aqui ou na lista da caixa.'} Nada é gravado até salvar o diagrama.</p>
          <label>Terminal de origem<select value={start} onChange={event => { setStart(event.target.value); setPendingConnection(null); }}><option value="">Selecione</option>
            {selectedOptions.filter(([key]) => key.endsWith(':source')).map(([key]) => <option key={key} value={key}>{optionLabel(key)}</option>)}</select></label>
          <label>Terminal de destino<select value={end} onChange={event => { setEnd(event.target.value); setPendingConnection(null); }}><option value="">Selecione</option>
            {selectedOptions.filter(([key]) => key.endsWith(':target')).map(([key]) => <option key={key} value={key}>{optionLabel(key)}</option>)}</select></label>
          {problem ? <p className="inv-error" role="status">{problem}</p> : start && end &&
            <p className="splice-guided-preview">
              <strong>{isFusion ? 'Fusão de fibras' : 'Ligação óptica'}</strong><br />
              {optionLabel(start)} → {optionLabel(end)}
            </p>}
          <button className="inv-secondary" type="button" disabled={!isValid({ sourceHandle: start, targetHandle: end })}
            onClick={() => completeConnection({ source: diagram.handles.get(start)!.nodeId, target: diagram.handles.get(end)!.nodeId, sourceHandle: start, targetHandle: end })}>{dio ? 'Preparar fusão' : 'Conectar terminais'}</button>
        </details>
        {pendingConnection && <form ref={pendingForm} className="inv-form" onSubmit={event => { event.preventDefault(); completeConnection(pendingConnection, new FormData(event.currentTarget)); }}>
          <strong>{dio ? 'Confirmar o que existe nas pontas distantes' : 'Terminar fibras livres'}</strong>
          {[pendingConnection.sourceHandle, pendingConnection.targetHandle].map((handle, index) => {
            const terminal = handle ? diagram.handles.get(handle)?.terminal : undefined;
            if (terminal?.end.kind !== 'fiber' || diagram.fiberLinks.has(terminal.end.fiber_id)) return null;
            const fiberId = terminal.end.fiber_id;
            const remoteAsset = data.assets.find(asset => asset.id === terminal.remoteAsset);
            const allowPending = remoteAsset && ['cto', 'splice', 'dio', 'odf'].includes(remoteAsset.kind) && !selectedRemotes.has(remoteAsset.id);
            const choices = data.ports.filter(port => !selectedRemotes.has(port.asset_id) && ['pon', 'optical'].includes(port.kind)
              && (port.editor_fiber_id == null || port.editor_fiber_id === fiberId)
              && port.direction === (index === 0 ? 'out' : 'in') && (!terminal.remoteAsset || port.asset_id === terminal.remoteAsset));
            const label = `Porta remota ${index === 0 ? 'da origem' : 'do destino'} · ${terminal.label}`;
            return <label key={index}>{label}<select aria-label={label} name={`remote-${index}`} required defaultValue="">
              <option value="">Selecione</option>{allowPending && <option value="pending">Fibra ainda sem terminação em {remoteAsset.code}</option>}{choices.map(port => {
                const used = remoteOccupied(port.id, index);
                return <option key={port.id} value={port.id} disabled={used}>{portLabel(port, data)}{used ? ' · Ocupada' : ''}</option>;
              })}</select>
              {!choices.some(port => !remoteOccupied(port.id, index)) && <small>{allowPending ? 'Você pode documentar a fusão local e deixar a ponta distante sem terminação.' : 'Nenhuma porta remota livre compatível. Cadastre a ponta/porta real antes de continuar.'}</small>}
            </label>;
          })}
          <button className="inv-primary" type="submit">Confirmar terminais</button>
          <button className="inv-secondary" type="button" onClick={() => setPendingConnection(null)}>Cancelar</button>
        </form>}
        {layout && <SpliceInspection dio={dio} diagram={diagram} occupied={occupied} selected={[start, end]} allowSelection={!busy}
          onSelect={selectTerminal} onFocusFiber={focusFiber} focusedFiberId={spotlightFiber} onEdge={selectEdge} allowCable={!dirty && !busy} onCable={id => onOpenCable(id)} onTraceFiber={onTraceFiber} />}
        <section className="inv-form" aria-label="Orçamento óptico da saída">
          <h3>Orçamento óptico da saída</h3>
          <label>Saída para rastrear<select value={tracePort} onChange={event => void calculatePath(event.target.value)}>
            <option value="">Selecione</option>{outputPorts.map(port => <option key={port.id} value={port.id}>{portLabel(port, data)}</option>)}</select></label>
          {dirty && <p className="inv-muted">O cálculo usa as conexões já salvas.</p>}
          {trace && <>
            {tracedPower ? <><p>{tracedPower.dbm === null ? 'TX não cadastrado na PON' : `${number(tracedPower.dbm)} dBm estimados · 1490 nm`}</p>
              <p>Perda acumulada {number(tracedPower.lossDb)} dB · distância {number(tracedPower.distanceM / 1000)} km</p>
              {tracedPower.usesDefaults && <small>Inclui parâmetros de referência / traçado.</small>}</> : <p>Sem caminho GPON válido para estimar potência.</p>}
            <ol className="splice-path">{trace.steps.map(step => <li key={step.port_id}>{step.asset_code} · {step.port_label}{step.cable_code && ` · ${step.cable_code}`}</li>)}</ol>
            <button type="button" className="inv-secondary" disabled={dirty || !trace.steps.length} onClick={() => onMap(trace.steps)}>Mostrar caminho no mapa</button>
          </>}
        </section>
      </aside>
    </div>}
  </section>;
}
