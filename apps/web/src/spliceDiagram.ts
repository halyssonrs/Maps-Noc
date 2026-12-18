import type { Edge, Node, XYPosition } from '@xyflow/react';
import { cableFiberLayout, type CableMark } from './cableLayout';
import type { Asset, FiberStatus, Inventory, SplitterProfile } from './inventory';

export type End = { kind: 'port'; port_id: number } | { kind: 'draft'; client_id: string; index: number }
  | { kind: 'fiber'; fiber_id: number; remote_port_id?: number; remote_pending?: boolean; sheetEnd?: 'A' | 'Z' };
export type Action = { op: 'add'; client_id: string; code: string; name: string; profile: SplitterProfile; template_id?: number }
  | { op: 'edit'; asset_id: number; name: string; profile: SplitterProfile }
  | { op: 'archive'; asset_id: number } | { op: 'remove'; edge_id: number }
  | { op: 'connect'; source: End; target: End };
export interface Draft { actions: Action[]; positions: Record<string, XYPosition> }
export type Side = 'source' | 'target';
export interface Terminal extends CableMark {
  end: End; label: string; sides: Side[]; direction?: 'in' | 'out' | null; status?: FiberStatus; remoteAsset?: number | null; note?: string;
}
export interface Group { title?: string; terminals: Terminal[]; mark?: CableMark }
export type BoxNode = Node<{
  label: string; detail: string; groups: Group[]; category: 'box' | 'component' | 'cable';
  asset?: Asset; profile?: SplitterProfile; draftId?: string; focusFiberId?: number; spotlightFiberId?: number;
  spotlight?: boolean; spotlightTerminals?: ReadonlySet<string>; spotlightGaps?: ReadonlySet<string>;
  cableId?: number; cableSides?: Side[]; openTerminals?: string[]; onInitialize?: () => void; onSelectTerminal?: (side: Side, key: string) => void; onFocusFiber?: (id: number) => void;
}, 'optical'>;

export function handleId(end: End, side: Side): string {
  const key = end.kind === 'port' ? `p:${end.port_id}` : end.kind === 'fiber' ? `f:${end.fiber_id}${end.sheetEnd ? `-${end.sheetEnd}` : ''}` : `d:${end.client_id}:${end.index}`;
  return `${key}:${side}`;
}

export const isDioFusionPanel = (asset: Asset) => asset.kind === 'dio' || asset.kind === 'odf';

export function spliceDiagram(data: Inventory, box: Asset, draft: Draft) {
  const removed = new Set(draft.actions.flatMap(action => action.op === 'remove' ? [action.edge_id] : []));
  const archived = new Set(draft.actions.flatMap(action => action.op === 'archive' ? [action.asset_id] : []));
  const edited = new Map(draft.actions.flatMap(action => action.op === 'edit' ? [[action.asset_id, action] as const] : []));
  const dio = isDioFusionPanel(box);
  const local = [box, ...data.assets.filter(asset => !dio && asset.mount_id === box.id && !archived.has(asset.id))];
  const localIds = new Set(local.map(asset => asset.id));
  const ports = new Map(data.ports.map(port => [port.id, port]));
  const virtualByFiber = new Map<number, {direction: 'in' | 'out' | null}[]>();
  for (const port of data.ports) if (port.editor_fiber_id && localIds.has(port.asset_id)) {
    const values = virtualByFiber.get(port.editor_fiber_id) ?? [];
    values.push({direction:port.direction}); virtualByFiber.set(port.editor_fiber_id,values);
  }
  const fiberLinks = new Map(data.links.filter(link => link.fiber_id !== null && !removed.has(link.id)).map(link => [link.fiber_id, link]));
  const fibers = new Map(data.fibers.map(fiber => [fiber.id, fiber]));
  const links = new Map(data.links.map(link => [link.id, link]));
  const cablesById = new Map(data.cables.map(cable => [cable.id, cable]));
  function fiberReference(edgeId: number | null | undefined) {
    const fiberId = edgeId == null ? undefined : links.get(edgeId)?.fiber_id;
    const fiber = fiberId == null ? undefined : fibers.get(fiberId);
    const cable = fiber && cablesById.get(fiber.cable_id);
    return fiber && cable ? `${cable.code} · FO ${fiber.strand}` : undefined;
  }
  const cableIds = new Set<number>();
  for (const [id, link] of fiberLinks) {
    const fiber = id === null ? undefined : fibers.get(id);
    if (fiber && [link.upstream_port_id, link.downstream_port_id].some(id => localIds.has(ports.get(id)?.asset_id ?? 0))) cableIds.add(fiber.cable_id);
  }
  const nodes: BoxNode[] = [];
  const handles = new Map<string, { nodeId: string; terminal: Terminal }>();
  function node(id: string, descriptor: BoxNode['data'], position: XYPosition) {
    nodes.push({ id, type: 'optical', position: draft.positions[id] ?? position, data: descriptor, dragHandle: '.splice-node-title' });
    for (const group of descriptor.groups) for (const terminal of group.terminals) for (const side of terminal.sides) {
      handles.set(handleId(terminal.end, side), { nodeId: id, terminal });
    }
  }
  for (const [index, asset] of local.entries()) {
    const isBox = index === 0;
    const edit = edited.get(asset.id);
    const profile = edit?.profile ?? asset.splitter_profile ?? undefined;
    const terminals = data.ports.filter(port => !dio && port.asset_id === asset.id && port.kind === 'optical' && port.direction && !port.editor_fiber_id)
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { numeric: true }))
      .map<Terminal>(port => ({ end: { kind: 'port', port_id: port.id }, label: port.label + (profile && /^OUT-[0-9]+$/.test(port.label) && profile.shares[Number(port.label.slice(4)) - 1] !== undefined ?
          ` · ${profile.shares[Number(port.label.slice(4)) - 1].toLocaleString('pt-BR', { maximumFractionDigits: 3 })}%` : ''), direction: port.direction, note: port.notes,
        sides: isBox ? ['source', 'target'] : [port.direction === 'in' ? 'target' : 'source'] }));
    node(isBox ? 'box' : `a:${asset.id}`, { label: edit?.name ?? asset.name, detail: dio ? 'Bandeja traseira · fusão direta' : profile ? `Splitter 1:${profile.outputs}` : asset.code,
      groups: [{ terminals }], category: isBox ? 'box' : 'component', asset, profile },
    dio ? { x: 525, y: -95 } : { x: 360 + (index % 2) * 315, y: Math.floor(index / 2) * 370 });
  }
  for (const action of draft.actions) if (action.op === 'add') {
    const terminals: Terminal[] = Array.from({ length: action.profile.outputs + 1 }, (_, index) => ({
      end: { kind: 'draft', client_id: action.client_id, index }, sides: [index === 0 ? 'target' : 'source'], direction: index === 0 ? 'in' : 'out',
      label: index === 0 ? 'IN' : `OUT-${index} · ${action.profile.mode === 'balanced' ? (100 / action.profile.outputs).toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : action.profile.shares[index - 1]}%`,
    }));
    node(`new:${action.client_id}`, { label: action.name, detail: `Splitter 1:${action.profile.outputs} · pendente`,
      groups: [{ terminals }], category: 'component', profile: action.profile, draftId: action.client_id }, { x: 680, y: nodes.length * 110 });
  }
  let incoming = 0, outgoing = 0;
  for (const cable of data.cables) {
    const origin = localIds.has(cable.origin_asset_id ?? 0);
    const destination = localIds.has(cable.destination_asset_id ?? 0);
    if (!origin && !destination && !cableIds.has(cable.id)) continue;
    const template = data.cable_templates.find(model => model.id === cable.template_id);
    const remote = data.assets.find(asset => asset.id === (destination && !origin ? cable.origin_asset_id : cable.destination_asset_id));
    const layout = cableFiberLayout(cable, template, data.fibers.filter(fiber => fiber.cable_id === cable.id));
    const groups = [...layout].map(([tube, group]): Group => ({ title: tube ? `Tubo ${tube}` : 'Fibras', mark: group.mark,
      terminals: group.fibers.map(fiber => {
        const edge = fiberLinks.get(fiber.id);
        const sides: Side[] = [];
        const virtual = virtualByFiber.get(fiber.id) ?? [];
        if (edge ? localIds.has(ports.get(edge.downstream_port_id)?.asset_id ?? 0) : virtual.length ? virtual.some(p=>p.direction==='in') : destination) sides.push('source');
        if (edge ? localIds.has(ports.get(edge.upstream_port_id)?.asset_id ?? 0) : virtual.length ? virtual.some(p=>p.direction==='out') : origin) sides.push('target');
        const physicallyTerminated = dio && edge && [edge.upstream_port_id, edge.downstream_port_id].some(id => {
          const port = ports.get(id);
          return port?.asset_id === box.id && !port.editor_fiber_id;
        });
        if (physicallyTerminated) sides.length = 0;
        return { end: { kind: 'fiber', fiber_id: fiber.id }, note: physicallyTerminated ? 'Já terminada em pigtail neste painel' : undefined, label: `FO ${fiber.strand}${fiber.mark ? ` · ${fiber.mark}` : ''}`,
          color: fiber.color, tracer: fiber.tracer, mark: fiber.mark, sides, status: fiber.inventory_state === 'maintenance' ? 'maintenance' :
            fiber.inventory_state === 'reserved' ? 'reserved' : edge ? 'occupied' : 'free',
          remoteAsset: remote?.kind === 'pole' ? null : remote?.id };
      }),
    }));
    const cableSides = [...new Set(groups.flatMap(group => group.terminals.flatMap(terminal => terminal.sides)))];
    if (dio || !groups.length) {
      if (destination && !cableSides.includes('source')) cableSides.push('source');
      if (origin && !cableSides.includes('target')) cableSides.push('target');
    }
    const isIncoming = cableSides.includes('source');
    node(`c:${cable.id}`, { label: cable.code, detail: cable.name, category: 'cable', groups, cableId: cable.id, cableSides },
      { x: isIncoming ? 15 : 1030, y: (isIncoming ? incoming++ : outgoing++) * 440 });
  }

  const edges: Edge<{ pending: boolean; label: string; note?: string; references?: { source?: string; target?: string }; fusionFibers?: readonly [number, number] }>[] = [];
  function edge(id: string, from: End, to: End, pending = false, label = 'Ligação óptica',
    references?: { source?: string; target?: string }, note?: string, fusionFibers?: readonly [number, number]) {
    const a = handleId(from, 'source'), z = handleId(to, 'target');
    const source = handles.get(a), target = handles.get(z);
    if (!source || !target) return;
    const trayFusion = dio && label === 'Fusão';
    edges.push({ id, source: source.nodeId, sourceHandle: a, target: target.nodeId, targetHandle: z,
      ...(trayFusion ? {label: pending ? 'Fusão · rascunho' : 'Fusão',
        labelStyle: {fill:'#c8f7f5',fontWeight:650}, labelBgStyle: {fill:'#173140',fillOpacity:1}, labelBgPadding:[7,4] as [number,number]} : {}),
      style: { stroke: source.terminal.color ?? target.terminal.color ?? '#58d2db', strokeWidth: 2,
        strokeDasharray: pending ? '5 4' : undefined }, data: { pending, label, references, note, fusionFibers } });
  }
  function portEnd(id: number): End {
    const fiber = ports.get(id)?.editor_fiber_id;
    return fiber ? { kind: 'fiber', fiber_id: fiber } : { kind: 'port', port_id: id };
  }
  for (const link of data.links) {
    if (removed.has(link.id) || link.kind === 'split') continue;
    const up = portEnd(link.upstream_port_id), down = portEnd(link.downstream_port_id);
    if (link.kind === 'fiber' && link.fiber_id !== null) {
      const fiber: End = { kind: 'fiber', fiber_id: link.fiber_id };
      if (down.kind === 'port') edge(`edge:${link.id}:in`, fiber, down, false, 'Terminação de fibra', undefined, link.notes);
      if (up.kind === 'port') edge(`edge:${link.id}:out`, up, fiber, false, 'Terminação de fibra', undefined, link.notes);
    } else {
      const incoming = link.splice_in_edge_id == null ? null : links.get(link.splice_in_edge_id)?.fiber_id;
      const outgoing = link.splice_out_edge_id == null ? null : links.get(link.splice_out_edge_id)?.fiber_id;
      edge(`edge:${link.id}`, up, down, false,
        link.continuous ? 'Passagem sem corte' : link.splice_in_edge_id != null && link.splice_out_edge_id != null ? 'Fusão' : 'Emenda ou jumper',
        { source: fiberReference(link.splice_in_edge_id), target: fiberReference(link.splice_out_edge_id) }, link.notes, incoming != null && outgoing != null ? [incoming, outgoing] : undefined);
    }
  }
  draft.actions.forEach((action, index) => {
    if (action.op === 'connect') edge(`draft:${index}`, action.source, action.target, true,
      action.source.kind === 'fiber' && action.target.kind === 'fiber' ? 'Fusão' : 'Ligação óptica');
  });
  const successors = new Map<string, string[]>();
  const addSuccessor = (up: string, down: string) => successors.set(up, [...(successors.get(up) ?? []), down]);
  const terminalKey = (id: string) => id.slice(0, id.lastIndexOf(':'));
  for (const edge of edges) if (edge.sourceHandle && edge.targetHandle) addSuccessor(terminalKey(edge.sourceHandle), terminalKey(edge.targetHandle));
  for (const link of data.links) if (link.kind === 'split' && localIds.has(ports.get(link.upstream_port_id)?.asset_id ?? 0)) {
    addSuccessor(`p:${link.upstream_port_id}`, `p:${link.downstream_port_id}`);
  }
  for (const action of draft.actions) if (action.op === 'add') {
    for (let index = 1; index <= action.profile.outputs; index++) addSuccessor(`d:${action.client_id}:0`, `d:${action.client_id}:${index}`);
  }
  function createsCycle(source: string, target: string) {
    const upstream = terminalKey(source);
    const toVisit = [terminalKey(target)];
    const seen = new Set<string>();
    while (toVisit.length) {
      const key = toVisit.pop()!;
      if (key === upstream) return true;
      if (!seen.has(key)) toVisit.push(...(successors.get(key) ?? []));
      seen.add(key);
    }
    return false;
  }
  return { nodes, edges, handles, fiberLinks, createsCycle };
}
