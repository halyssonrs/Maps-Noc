import { cordCompatible, isCableModel } from './cabling';
import { OltCatalogPicker } from './OltCatalogPicker';
import { NetworkPanelPicker } from './NetworkPanelPicker';
import { EquipmentIdentityEditor } from './EquipmentIdentityEditor';
import { AutomaticPortFields, MissingPortsNotice, readPortPlan } from './AutomaticPortFields';
import { findAuxiliaryPanel } from './auxiliaryPanelCatalog';
import { findNetworkPanel } from './networkPanelCatalog';
import { opticalOltOutput, PopOltPanel } from './PopOltPanel';
import { OpticalSchematic } from './CtoSchematic';
import { popSchematic } from './popSchematic';
import { DioPanel } from './DioPanel';
import { externalLinks, isOpticalDio } from './dioTopology';
import { RackElevation, type RackFocus } from './RackElevation';
import { PopRackOverview } from './PopRackOverview';
import { occupiedRackUnits, rackDimensions, rackMounts } from './rackMounts';
import { usePortLeds, PortLed, portLedState } from './PortLed';
import { PortDetail } from './PortDetail';
import { createEquipmentPhotoLookup, EquipmentPhoto, NetworkPhotoReference, AuxiliaryPhotoReference } from './EquipmentPhoto';
import { ArchiveDialog, type DeletionTarget } from './deletionUi';
import { hasAutomaticCode, matchesModel } from './inventory';
import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import {
  ArrowLeft, Box, Cable, Cpu, GitFork, HardDrive, Network, Pencil, Plus, RefreshCw, Save, Server,
  SquareTerminal, Trash2, X,
} from 'lucide-react';
import { portLabel, requestInventory, resolveCatalogCode, type Asset, type AssetKind, type Inventory, type InventoryLink, type Port } from './inventory';

interface Props {
  data: Inventory;
  siteId: number;
  initialRackId?: number;
  initialAssetId?: number;
  explore?: boolean;
  canConfigurePorts?: boolean;
  canEditEquipment?: boolean;
  onDioFusions?: (id: number) => void;
  onTraceFiber?: (cableId: number, fiberId: number) => void;
  onTracePort?: (portId: number) => void;
  onClose: () => void;
  onReload: () => Promise<void>;
}

type Tab = 'visao' | 'esquema' | 'equipamentos' | 'portas' | 'conexoes' | 'caminho';

const KINDS: { kind: AssetKind; label: string; icon: typeof Server }[] = [
  { kind: 'olt', label: 'OLT', icon: Server },
  { kind: 'switch', label: 'Switch', icon: Network },
  { kind: 'router', label: 'Roteador NE8000', icon: Cpu },
  { kind: 'dio', label: 'DIO', icon: GitFork },
  { kind: 'server', label: 'Servidor', icon: HardDrive },
  { kind: 'patch_cord', label: 'Patch cord', icon: Cable },
  { kind: 'equipment', label: 'Equipamento genérico', icon: Box },
  { kind: 'optical_module', label: 'Módulo óptico', icon: Box },
  { kind: 'rack', label: 'Rack', icon: HardDrive },
  { kind: 'splitter', label: 'Splitter', icon: GitFork },
  { kind: 'cto', label: 'CTO', icon: SquareTerminal },
  { kind: 'ont', label: 'ONU', icon: Box },
];

interface EquipmentForm {
  code: string;
  name: string;
  kind: AssetKind;
  vendor: string;
  model: string;
  serial: string;
  ipAddress: string;
  capacity: string;
  slotCount: string;
  ctoCapacity: string;
  mountId: string;
  slot: string;
  templateId: string;
  rackHeight: string;
  notes: string;
}

const emptyEquipment: EquipmentForm = {
  code: '', name: '', kind: 'olt', vendor: '', model: '', serial: '', ipAddress: '',
  capacity: '', slotCount: '', ctoCapacity: '', mountId: '', slot: '', templateId: '', rackHeight: '', notes: '',
};

interface LinkForm {
  upstream_port_id: string;
  downstream_port_id: string;
  kind: 'fiber' | 'split' | 'patch' | 'cord';
  cord_template_id?: string;
  fiber_id: string;
  notes: string;
}

interface PathStep {
  port: Port;
  asset: Asset;
  link?: InventoryLink;
  cable?: { id: number; code: string };
}

function findPath(data: Inventory, startId: number): { steps: PathStep[]; complete: boolean } {
  const ports = new Map(data.ports.map((port) => [port.id, port]));
  const assets = new Map(data.assets.map((asset) => [asset.id, asset]));
  const fibers = new Map(data.fibers.map((fiber) => [fiber.id, fiber]));
  const cables = new Map(data.cables.map((cable) => [cable.id, cable]));
  const steps: PathStep[] = [];
  let current = startId;
  const visited = new Set<number>();
  while (current && !visited.has(current)) {
    visited.add(current);
    const port = ports.get(current);
    const asset = port ? assets.get(port.asset_id) : undefined;
    if (!port || !asset) break;
    const link = data.links.find((edge) => edge.upstream_port_id === current && !visited.has(edge.downstream_port_id));
    const fiber = link?.fiber_id ? fibers.get(link.fiber_id) : undefined;
    steps.push({ port, asset, link, cable: fiber ? cables.get(fiber.cable_id) : undefined });
    if (asset.kind === 'ont') break;
    if (!link) break;
    current = link.downstream_port_id;
  }
  return { steps, complete: steps.length > 0 && steps[steps.length - 1].asset.kind === 'ont' };
}

function portAsset(data: Inventory, portId: number): Asset | undefined {
  const port = data.ports.find(({ id }) => id === portId);
  return port ? data.assets.find(({ id }) => id === port.asset_id) : undefined;
}

export function PopWorkspace({ data, siteId, initialRackId, initialAssetId, explore, canConfigurePorts = true, canEditEquipment = true, onDioFusions, onTraceFiber, onTracePort, onClose, onReload }: Props) {
  const leds = usePortLeds(data, siteId);
  const [detailPort, setDetailPort] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>(initialAssetId && !initialRackId ? 'equipamentos' : 'visao');
  const [query, setQuery] = useState('');
  const [archiveTarget, setArchiveTarget] = useState<DeletionTarget | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<number | null>(initialAssetId ?? null);
  const [activeRackId, setActiveRackId] = useState<number | null>(initialRackId ?? null);
  const [equipmentOpen, setEquipmentOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  const [duplicateAsset, setDuplicateAsset] = useState<Asset | null>(null);
  const equipmentDialog = useRef<HTMLDialogElement>(null);
  const dialogOffset = useRef({ x: 0, y: 0 });
  const dialogDrag = useRef<{
    pointerId: number; x: number; y: number; bounds: DOMRect; offset: { x: number; y: number };
  } | null>(null);

  useEffect(() => {
    const dialog = equipmentDialog.current;
    if (!equipmentOpen || !dialog) return;
    dialog.showModal();
    const resetPosition = () => {
      dialogDrag.current = null;
      dialogOffset.current = { x: 0, y: 0 };
      dialog.style.translate = '';
    };
    window.addEventListener('resize', resetPosition);
    return () => {
      dialog.close();
      resetPosition();
      window.removeEventListener('resize', resetPosition);
    };
  }, [equipmentOpen]);

  function gripEquipmentDialog(event: PointerEvent<HTMLElement>) {
    const dialog = equipmentDialog.current;
    if (!dialog || !event.isPrimary || event.button !== 0 || (event.target as Element).closest('button')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dialogDrag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      bounds: dialog.getBoundingClientRect(),
      offset: dialogOffset.current,
    };
  }

  function moveEquipmentDialog(event: PointerEvent<HTMLElement>) {
    const dialog = equipmentDialog.current;
    const drag = dialogDrag.current;
    if (!dialog || drag?.pointerId !== event.pointerId) return;
    const { bounds, offset } = drag;
    const x = offset.x + Math.max(-bounds.left, Math.min(window.innerWidth - bounds.right, event.clientX - drag.x));
    const y = offset.y + Math.max(-bounds.top, Math.min(window.innerHeight - bounds.bottom, event.clientY - drag.y));
    dialogOffset.current = { x, y };
    dialog.style.translate = `${x}px ${y}px`;
  }

  function closeEquipment() {
    equipmentDialog.current?.close();
    setEquipmentOpen(false);
  }
  const [portOpen, setPortOpen] = useState(false);
  const [traceStart, setTraceStart] = useState('');
  const [modelQuery, setModelQuery] = useState('');
  const [equipment, setEquipment] = useState<EquipmentForm>(emptyEquipment);
  const [portForm, setPortForm] = useState({ asset_id: '', label: '', kind: 'optical' as Port['kind'], direction: 'out' as 'in' | 'out', notes: '' });
  const [linkForm, setLinkForm] = useState<LinkForm>({ upstream_port_id: '', downstream_port_id: '', kind: 'fiber', fiber_id: '', notes: '' });
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);

  const pop = data.sites.find(({ id }) => id === siteId);
  const popAssets = useMemo(() => data.assets.filter((asset) => asset.site_id === siteId), [data, siteId]);
  const photoFor = useMemo(() => createEquipmentPhotoLookup(data.equipment_templates), [data.equipment_templates]);
  const racks = useMemo(() => popAssets.filter((asset) => asset.kind === 'rack'), [popAssets]);
  const mounts = useMemo(() => rackMounts(data, racks), [data, racks]);
  const rackHeading = useRef<HTMLHeadingElement>(null);
  const [rackFocus, setRackFocus] = useState<RackFocus | undefined>();
  const activeRack = racks.find(({ id }) => id === activeRackId) ?? racks[0] ?? null;
  function selectRack(rackId: number) {
    setRackFocus(undefined); setActiveRackId(rackId); setSelectedAssetId(rackId); setTab('visao');
  }
  function openRackCard(rackId: number) {
    selectRack(rackId);
    rackHeading.current?.focus();
  }
  function openRackConnection(target: RackFocus) {
    setRackFocus(target); setActiveRackId(target.rackId); setSelectedAssetId(target.assetId); setTab('visao');
  }
  const rackText = (rack: Asset) => rack.name && rack.name !== rack.code ? `${rack.name} · ${rack.code}` : rack.code;
  const selectedAsset = popAssets.find(({ id }) => id === selectedAssetId) ?? popAssets[0] ?? null;
  const filteredAssets = popAssets.filter((asset) => {
    const term = query.trim().toLowerCase();
    return !term || `${asset.code} ${asset.catalog_code ?? ''} ${asset.name ?? ''} ${asset.vendor ?? ''} ${asset.model ?? ''}`.toLowerCase().includes(term);
  });
  const portsOf = (assetId: number | null | undefined): Port[] => assetId ? data.ports.filter((port) => port.asset_id === assetId) : [];
  const portKindOptions = (kind: Asset['kind']): Port['kind'][] => {
    switch (kind) {
      case 'olt': return ['pon', 'optical', 'ethernet'];
      case 'switch': case 'router': return ['ethernet', 'optical'];
      case 'server': case 'equipment': return ['ethernet', 'optical'];
      case 'dio': case 'odf': return ['optical','ethernet'];
      case 'splitter': case 'cto': case 'splice': case 'optical_module': return ['optical'];
      case 'patch_cord': return ['optical', 'ethernet'];
      case 'ont': return ['optical','ethernet'];
      default: return [];
    }
  };
  const allowedPortKinds = selectedAsset ? portKindOptions(selectedAsset.kind) : [];
  const selectedPorts = portsOf(selectedAsset?.id);
  function openDioPorts(id: number) {
    setSelectedAssetId(id);
    setPortOpen(false);
    setTab('portas');
  }
  const mountAssets = popAssets.filter((asset) => {
    if (equipment.kind === 'rack') return false;
    if (equipment.kind === 'dio') return asset.kind === 'rack' || asset.kind === 'cto' || asset.kind === 'pole';
    if (equipment.kind === 'splitter') return asset.kind === 'cto' || asset.kind === 'pole';
    if (equipment.kind === 'olt' || equipment.kind === 'switch' || equipment.kind === 'router' || equipment.kind === 'server' || equipment.kind === 'optical_module') return asset.kind === 'rack' || asset.kind === 'pole';
    return asset.kind === 'pole';
  });
  const usedFibers = new Set(data.links.map((link) => link.fiber_id).filter((id): id is number => id !== null));
  const freeFibers = data.fibers.filter((fiber) => !usedFibers.has(fiber.id) && (fiber.status ?? 'free') === 'free');
  const popAssetIds = new Set(popAssets.map(({ id }) => id));
  const popLinks = data.links.filter((link) => {
    const upstream = portAsset(data, link.upstream_port_id);
    const downstream = portAsset(data, link.downstream_port_id);
    return (upstream && popAssetIds.has(upstream.id)) || (downstream && popAssetIds.has(downstream.id));
  });
  const mountAsset = equipment.mountId ? popAssets.find(({ id }) => id === Number(equipment.mountId)) : null;
  const selectedUpstreamAsset = linkForm.upstream_port_id ? portAsset(data, Number(linkForm.upstream_port_id)) : null;
  const isSplitAsset = (asset: Asset | undefined) => asset?.kind === 'splitter' || asset?.kind === 'dio';
  const isPatchAsset = (asset: Asset | undefined) => asset?.kind === 'cto' || asset?.kind === 'splice' || asset?.kind === 'odf';
  const fiberUpstream = data.ports
    .filter((port) => port.direction === 'out' && (port.kind === 'pon' || port.kind === 'optical') && portAsset(data, port.id)?.kind !== 'ont')
    .map((port) => ({ port, asset: portAsset(data, port.id) }));
  const fiberDownstream = data.ports
    .filter((port) => port.direction === 'in' && port.kind === 'optical' && portAsset(data, port.id)?.kind !== 'olt')
    .map((port) => ({ port, asset: portAsset(data, port.id) }));
  const splitUpstream = data.ports.filter((port) => port.direction === 'in' && port.kind === 'optical' && isSplitAsset(portAsset(data, port.id)));
  const splitDownstream = selectedUpstreamAsset && isSplitAsset(selectedUpstreamAsset)
    ? data.ports.filter((port) => port.asset_id === selectedUpstreamAsset.id && port.direction === 'out' && port.kind === 'optical')
    : [];
  const patchUpstream = data.ports.filter((port) => port.direction === 'in' && port.kind === 'optical' && isPatchAsset(portAsset(data, port.id)));
  const patchDownstream = selectedUpstreamAsset && isPatchAsset(selectedUpstreamAsset)
    ? data.ports.filter((port) => port.asset_id === selectedUpstreamAsset.id && port.direction === 'out' && port.kind === 'optical')
    : [];
  const linkedPortIds = new Set(externalLinks(data).flatMap(link => [link.upstream_port_id, link.downstream_port_id, link.secondary_dio_port_id ?? -1]));
  const cordFrom = popAssets.filter(a => a.kind === 'olt').flatMap(a => portsOf(a.id))
    .filter(port => opticalOltOutput(port) && !linkedPortIds.has(port.id));
  const cordTo = popAssets.filter(a => a.kind === 'dio' || a.kind === 'odf').flatMap(a => portsOf(a.id))
    .filter(port => port.kind === 'optical' && port.direction === 'in'
      && port.editor_fiber_id == null && !linkedPortIds.has(port.id));
  const cordStart = data.ports.find(p=>String(p.id)===linkForm.upstream_port_id);
  const cordEnd = data.ports.find(p=>String(p.id)===linkForm.downstream_port_id);
  const cordModels = data.equipment_templates.filter(t=>isCableModel(t,'optical')&&t.cabling?.form!=='DUPLEX'&&(!cordStart||cordCompatible(cordStart,cordEnd,t)));
  const path = useMemo(() => (traceStart ? findPath(data, Number(traceStart)) : null), [data, traceStart]);
  const opticalSheet = useMemo(() => tab === 'esquema' ? popSchematic(data, siteId) : null, [tab, data, siteId]);
  const netboxLayout = data.rack_layouts?.find(layout => layout.rack_id === activeRack?.id);
  const dims = activeRack && rackDimensions(activeRack, netboxLayout);
  const occupiedUnits = activeRack && dims ? occupiedRackUnits(mounts.get(activeRack.id) ?? [], dims.height, dims.start) : 0;

  if (!pop) {
    return <section className="pop-workspace"><div className="pop-panel"><p>POP não encontrado.</p><button type="button" onClick={onClose}>Fechar</button></div></section>;
  }

  async function reload() {
    setNotice('');
    await onReload();
  }

  function defaultCapacity(kind: AssetKind): string {
    if (kind === 'rack') return '24';
    if (kind === 'server' || kind === 'patch_cord' || kind === 'optical_module') return '1';
    return '';
  }

  function openEquipment(kind: AssetKind = 'olt', rackId?: number) {
    setDuplicateAsset(null);
    setModelQuery('');
    setFailure('');
    setNotice('');
    setEquipment({
      ...emptyEquipment,
      kind,
      capacity: defaultCapacity(kind),
      slotCount: kind === 'rack' ? '24' : '',
      mountId: rackId ? String(rackId) : '',
      templateId: '',
    });
    setEquipmentOpen(true);
  }

  function editEquipmentIdentity(asset: Asset) {
    if (!canEditEquipment) return;
    closeEquipment();
    setDuplicateAsset(null);
    setFailure('');
    setSelectedAssetId(asset.id);
    setEditingAsset(asset);
  }

  function chooseKind(kind: AssetKind) {
    setModelQuery('');
    setEquipment((current) => ({
      ...current,
      kind,
      vendor: '', model: '', rackHeight: '',
      capacity: defaultCapacity(kind),
      ctoCapacity: '',
      slotCount: kind === 'rack' ? '24' : '',
      mountId: '',
      slot: '',
      templateId: '',
    }));
  }

  function chooseTemplate(templateId: string, vendor?: string) {
    const template = data.equipment_templates.find(({ id }) => id === Number(templateId));
    setEquipment((current) => ({
      ...current,
      templateId,
      vendor: template?.vendor ?? (vendor !== undefined ? vendor : current.vendor),
      model: template?.model ?? (current.kind === 'olt' ? '' : current.model),
      rackHeight: template?.rack_height_u?.toString() ?? '',
      capacity: template?.capacity?.toString() ?? current.capacity,
      slotCount: template?.slot_count?.toString() ?? current.slotCount,
      ctoCapacity: template?.cto_capacity?.toString() ?? current.ctoCapacity,
    }));
  }

  async function submitEquipment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFailure('');
    setDuplicateAsset(null);
    setPending(true);
    try {
      if (!pop?.geometry) throw new Error('Informe a localização do POP em Inventário → Cadastro antes de cadastrar novos equipamentos manualmente.');
      const form = new FormData(event.currentTarget);
      const values = (key: string) => String(form.get(key) ?? '').trim();
      const enteredCode = values('code');
      const duplicate = enteredCode && data.assets.find(asset => asset.code === enteredCode);
      if (duplicate) {
        if (duplicate.site_id === siteId && duplicate.kind === equipment.kind) setDuplicateAsset(duplicate);
        throw new Error('Este código de equipamento já está em uso. ' +
          (hasAutomaticCode(equipment.kind) ? 'Para uma nova unidade, deixe o código em branco ou use outro identificador.' : 'Para uma nova unidade, informe outro identificador.'));
      }
      const mountId = values('mount') ? Number(values('mount')) : null;
      const slot = values('slot') ? Number(values('slot')) : null;
      if (equipment.kind === 'rack' && (!values('slotCount') || !values('code'))) throw new Error('Informe o código e o número de posições do rack.');
      if (mountId !== null && data.assets.find(({ id }) => id === mountId)?.kind === 'rack' && (slot === null || slot < 1)) {
        throw new Error('Informe a posição (slot) dentro do rack.');
      }
      if (mountId !== null && data.assets.find(({ id }) => id === mountId)?.kind !== 'rack' && slot !== null) {
        throw new Error('Este suporte não aceita posições de rack.');
      }
      if (equipment.kind === 'dio' || equipment.kind === 'server' || equipment.kind === 'patch_cord' || equipment.kind === 'optical_module') {
        if (!equipment.templateId && !values('capacity')) throw new Error('Informe a capacidade deste equipamento.');
      }
      const payload: Record<string, unknown> = {
        code: hasAutomaticCode(equipment.kind) ? values('code') || undefined : values('code'), name: values('name'), kind: equipment.kind,
        site_id: pop!.id, vendor: values('vendor') || null, model: values('model') || null,
        serial_number: values('serial') || null, ip_address: values('ipAddress') || null, notes: values('notes'),
        point: pop.geometry.coordinates,
        mount_id: mountId, slot,
      };
      if (equipment.templateId) payload.template_id = Number(equipment.templateId);
      const portPlan = readPortPlan(form);
      if (portPlan) payload.port_plan = portPlan;
      if (equipment.kind !== 'rack' && equipment.rackHeight) payload.rack_height_u = Number(equipment.rackHeight);
      if (equipment.kind === 'rack') {
        const slots = Number(values('slotCount'));
        payload.capacity = slots;
        payload.slot_count = slots;
        payload.mount_id = null;
        payload.slot = null;
      } else if (equipment.kind === 'cto') {
        if (!equipment.templateId && values('ctoCapacity')) payload.cto_capacity = Number(values('ctoCapacity'));
        payload.capacity = null;
        payload.slot_count = null;
      } else {
        payload.capacity = equipment.templateId ? null : (values('capacity') ? Number(values('capacity')) : null);
        payload.slot_count = null;
      }
      const result = await requestInventory<{ id: number; code: string }>('/assets', { method: 'POST', body: JSON.stringify(payload) });
      closeEquipment();
      setSelectedAssetId(result.id);
      setActiveRackId(null);
      await reload();
      setNotice(`${result.code} cadastrado no POP.`);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível cadastrar o equipamento.');
    } finally {
      setPending(false);
    }
  }

  async function submitPort(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFailure('');
    setPending(true);
    try {
      const form = new FormData(event.currentTarget);
      const assetId = Number(form.get('asset_id'));
      const kind = String(form.get('kind'));
      const asset = data.assets.find(({ id }) => id === assetId);
      const direction = kind === 'pon' ? 'out' : asset?.kind === 'ont' && kind === 'optical' ? 'in' : String(form.get('direction') || 'out');
      const payload = {
        asset_id: assetId, label: String(form.get('label') ?? '').trim(), kind,
        direction,
        notes: String(form.get('notes') ?? ''),
      };
      if (!payload.label) throw new Error('Informe o rótulo da porta.');
      await requestInventory('/ports', { method: 'POST', body: JSON.stringify(payload) });
      setPortOpen(false);
      setSelectedAssetId(assetId);
      await reload();
      setNotice(`Porta ${payload.label} criada.`);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível criar a porta.');
    } finally {
      setPending(false);
    }
  }

  async function removeLink(linkId: number) {
    if (pending) return;
    setFailure('');
    setPending(true);
    try {
      await requestInventory(`/links/${linkId}`, { method: 'DELETE' });
      await reload();
      setNotice('Conexão removida.');
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível remover a conexão.');
    } finally {
      setPending(false);
    }
  }

  async function submitLink() {
    if (pending) return;
    setFailure('');
    setPending(true);
    try {
      const kind = linkForm.kind;
      const payload = {
        upstream_port_id: Number(linkForm.upstream_port_id),
        downstream_port_id: Number(linkForm.downstream_port_id),
        kind: kind === 'cord' ? 'patch' : kind,
        ...(kind === 'cord' ? { cord_template_id: Number(linkForm.cord_template_id) } : {}),
        fiber_id: kind === 'fiber' ? Number(linkForm.fiber_id) : null,
        notes: linkForm.notes,
      };
      if (!linkForm.upstream_port_id || !linkForm.downstream_port_id) throw new Error('Selecione as portas upstream e downstream.');
      if (kind === 'cord' && !cordModels.some(model => String(model.id) === linkForm.cord_template_id)) throw new Error('Selecione o modelo de cordão óptico.');
      if (kind === 'fiber' && !linkForm.fiber_id) throw new Error('Escolha uma fibra livre para a conexão por cabo.');
      await requestInventory('/links', { method: 'POST', body: JSON.stringify(payload) });
      await reload();
      if (kind === 'cord') setLinkForm({ upstream_port_id: '', downstream_port_id: '', kind: 'cord', fiber_id: '', notes: '' });
      setNotice('Conexão óptica registrada.');
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível criar a conexão.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="pop-workspace" aria-label={`Ambiente do POP ${pop.code}`}>
      <header className="pop-header">
        <button type="button" className="pop-back" onClick={onClose}><ArrowLeft size={18} /> Voltar ao mapa</button>
        <div className="pop-title">
          <span className="pop-title-icon"><Server size={22} /></span>
          <div><span className="pop-kicker">POP / ambiente interno</span><h1>{pop.code}</h1><p>{pop.name}{pop.city ? ` · ${pop.city}` : ''}</p>{!pop.geometry && <p>Localização pendente · editar no Inventário</p>}</div>
        </div>
        <div className="pop-header-actions">
          {explore && <button type="button" className="inv-secondary" onClick={onClose}>
            <Network size={15} /> Explorar vínculos no mapa</button>}
          <span className="pop-stat"><strong>{popAssets.length}</strong><span>equipamentos</span></span>
          <button type="button" className="inv-secondary" onClick={() => void reload()}><RefreshCw size={15} /> Atualizar</button>
          <button type="button" className="inv-primary" onClick={() => openEquipment('olt')}><Plus size={16} /> Novo equipamento</button>
          <button type="button" className="plain-button pop-close" onClick={onClose} aria-label="Fechar ambiente do POP"><X size={20} /></button>
        </div>
      </header>

      <div className="pop-layout">
        <aside className="pop-sidebar">
          <div className="pop-sidebar-title"><span>Racks</span><strong>{racks.length}</strong></div>
          <div className="pop-rack-list" role="group" aria-label="Racks do POP">
            {racks.map((rack) => <button key={rack.id} type="button" className={activeRack?.id === rack.id ? 'pop-rack-item active' : 'pop-rack-item'}
              aria-pressed={activeRack?.id === rack.id} onClick={() => selectRack(rack.id)}>
              <strong>{rackText(rack)}</strong><small>{rack.slot_count ?? rack.capacity ?? 0} U · {portsOf(rack.id).length} portas</small>
            </button>)}
            {!racks.length && <p className="pop-muted">Nenhum rack cadastrado.</p>}
          </div>
          <div className="pop-sidebar-title"><span>Equipamentos</span><strong>{popAssets.length}</strong></div>
          <label className="pop-search">Filtrar<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Código, modelo ou fabricante" /></label>
          <div className="pop-equipment-list">
            {filteredAssets.map((asset) => {
              const Icon = KINDS.find(({ kind }) => kind === asset.kind)?.icon ?? Box;
              return <button key={asset.id} type="button" className={selectedAsset?.id === asset.id ? 'pop-equipment-item active' : 'pop-equipment-item'}
                onClick={() => { if (asset.kind === 'rack') selectRack(asset.id); else { setSelectedAssetId(asset.id); setTab('portas'); } }}>
                <EquipmentPhoto template={photoFor(asset)} className="pop-equipment-photo">
                    <span className="pop-equipment-icon"><Icon size={16} /></span>
                  </EquipmentPhoto>
                <span><strong>{asset.code}</strong><small>{asset.vendor ?? '—'} {asset.model ?? ''}</small><small>{asset.kind === 'rack' ? `${asset.slot_count ?? asset.capacity ?? 0} U` : asset.kind === 'cto' ? `CTO ${asset.cto_capacity ?? '—'} saídas` : `${asset.capacity ?? '—'} capacidade`}{asset.slot ? ` · slot ${asset.slot}` : ''}</small></span>
                <Plus size={14} />
              </button>;
            })}
            {!filteredAssets.length && <p className="pop-muted">Nenhum equipamento encontrado.</p>}
          </div>
        </aside>

        <main className="pop-main">
          <nav className="pop-tabs" aria-label="Seções do POP">
            <button type="button" className={tab === 'visao' ? 'active' : ''} onClick={() => setTab('visao')}>Visão do rack</button>
            <button type="button" className={tab === 'esquema' ? 'active' : ''} onClick={() => setTab('esquema')}>Esquema óptico</button>
            <button type="button" className={tab === 'equipamentos' ? 'active' : ''} onClick={() => setTab('equipamentos')}>Equipamentos</button>
            <button type="button" className={tab === 'portas' ? 'active' : ''} onClick={() => setTab('portas')}>Portas</button>
            <button type="button" className={tab === 'conexoes' ? 'active' : ''} onClick={() => setTab('conexoes')}>Conexões</button>
            <button type="button" className={tab === 'caminho' ? 'active' : ''} onClick={() => setTab('caminho')}>Caminho</button>
          </nav>

          {opticalSheet && <OpticalSchematic subject={pop} diagram={opticalSheet} heading="Estação · POP" metadata={[]} station
            stationPanel={highlight => <><PopOltPanel data={data} siteId={siteId} leds={leds} photoFor={photoFor} onConfigureModule={canConfigurePorts ? setDetailPort : undefined}
              onPorts={id => { setSelectedAssetId(id); setTab('portas'); }}
              onConnect={id => { setFailure(''); setLinkForm({ upstream_port_id: String(id),
                downstream_port_id: '', kind: 'cord', fiber_id: '', notes: '' }); setTab('conexoes'); }}
              canHighlight={id => opticalSheet.edges.some(edge => edge.id === id)} onHighlight={highlight} /><DioPanel data={data} siteId={siteId} onReload={onReload} onFusions={onDioFusions} onTraceFiber={onTraceFiber} canEdit={canEditEquipment} /></>} />}

          {tab === 'visao' && <div className="pop-overview">
            {racks.length > 0 && <PopRackOverview racks={racks} layouts={data.rack_layouts} mounts={mounts}
              selected={activeRack?.id} onOpen={openRackCard} />}
            <section className="pop-rack-panel">
              <div className="pop-section-head">
                <div><h2 ref={rackHeading} tabIndex={-1}>{activeRack ? activeRack.code : 'Rack'}</h2><p>{activeRack ? `${activeRack.slot_count ?? activeRack.capacity ?? 0} posições${netboxLayout ? ' · elevação NetBox' : ` · ${occupiedUnits} U ocupadas`}` : 'Cadastre um rack para visualizar as posições.'}</p></div>
                {activeRack && (netboxLayout ? <small className="inv-muted">Edite a montagem no NetBox</small> :
                  <button type="button" className="inv-secondary" onClick={() => openEquipment('olt', activeRack.id)}><Plus size={15} /> Equipamento no rack</button>)}
              </div>
              {racks.length > 1 && <label className="pop-rack-selector">
                Selecionar rack · {racks.length} no POP
                <select value={activeRack?.id ?? ''} onChange={event => selectRack(Number(event.target.value))}>
                  {racks.map(rack => <option key={rack.id} value={rack.id}>{rackText(rack)} · {rack.slot_count ?? rack.capacity ?? 0} U</option>)}
                </select>
              </label>}
              {activeRack && selectedAsset && canEditEquipment && (selectedAsset.mount_id === activeRack.id ||
                data.rack_placements?.some(placement => placement.rack_id === activeRack.id && placement.asset_id === selectedAsset.id)) &&
                <button type="button" className="inv-secondary" onClick={() => editEquipmentIdentity(selectedAsset)}>
                  <Pencil size={14} /> Editar equipamento · {selectedAsset.code}</button>}
              {activeRack ? <RackElevation data={data} rack={activeRack} layout={netboxLayout} leds={leds} onConfigureModule={canConfigurePorts ? setDetailPort : undefined}
                key={activeRack.id} mounts={mounts} racks={racks} initialFocus={rackFocus?.rackId === activeRack.id ? rackFocus : undefined}
                onOpenRack={openRackConnection} onSelect={setSelectedAssetId} onDioPorts={openDioPorts} onTracePort={onTracePort} photoFor={photoFor} onReload={reload} /> : <div className="pop-empty"><strong>Nenhum rack neste POP</strong><p>Crie um rack para receber OLTs, switches, roteadores, servidores, DIOs, patch cords e módulos ópticos.</p><button type="button" className="inv-primary" onClick={() => openEquipment('rack')}><Plus size={16} /> Criar rack</button></div>}
            </section>

            <section className="pop-equipment-grid">
              <div className="pop-section-head"><div><h2>Equipamentos do POP</h2><p>{popAssets.length} registros · clique para abrir portas e conexões</p></div>
                <button type="button" className="inv-secondary" onClick={() => openEquipment('olt')}><Plus size={15} /> Novo</button></div>
              <div className="pop-card-grid">
                {filteredAssets.map((asset) => {
                  const Icon = KINDS.find(({ kind }) => kind === asset.kind)?.icon ?? Box;
                  return <button key={asset.id} type="button" className={selectedAsset?.id === asset.id ? 'pop-card active' : 'pop-card'} onClick={() => { if (asset.kind === 'rack') selectRack(asset.id); else { setSelectedAssetId(asset.id); setTab('portas'); } }}>
                    <EquipmentPhoto template={photoFor(asset)} className="pop-equipment-photo">
                    <span className="pop-card-icon"><Icon size={20} /></span>
                  </EquipmentPhoto>
                    <div><strong>{asset.code}</strong><small>{asset.vendor ?? '—'} {asset.model ?? ''}</small>
                      <small>{asset.kind === 'rack' ? `Rack · ${asset.slot_count ?? asset.capacity ?? 0} U` : asset.kind === 'cto' ? `CTO · ${asset.cto_capacity ?? 0} saídas` : `${asset.capacity ?? '—'} capacidade`}{asset.slot ? ` · slot ${asset.slot}` : ''}</small>
                      <small>{portsOf(asset.id).length} portas</small></div>
                    <span className="pop-card-arrow">→</span>
                  </button>;
                })}
                {!filteredAssets.length && <p className="pop-muted">Nenhum equipamento no filtro.</p>}
              </div>
            </section>
          </div>}

          {tab === 'equipamentos' && <div className="pop-panel">
            <div className="pop-section-head"><div><h2>Cadastro de equipamentos</h2><p>Fabricante, modelo, slots, capacidade e portas.</p></div>
              <button type="button" className="inv-primary" onClick={() => openEquipment('olt')}><Plus size={16} /> Novo equipamento</button></div>
            <div className="pop-kind-grid">
              {KINDS.map(({ kind, label, icon: Icon }) => <button key={kind} type="button" className="pop-kind" onClick={() => openEquipment(kind)}><Icon size={18} />{label}</button>)}
            </div>
            <div className="pop-record-list">
              {filteredAssets.map((asset) => {
                const Icon = KINDS.find(({ kind }) => kind === asset.kind)?.icon ?? Box;
                return <article key={asset.id} className="pop-record">
                  <EquipmentPhoto template={photoFor(asset)} className="pop-equipment-photo">
                    <span className="pop-card-icon"><Icon size={18} /></span>
                  </EquipmentPhoto>
                  <div><strong>{asset.code}</strong><small>{asset.vendor ?? '—'} {asset.model ?? ''} · {asset.kind}{asset.catalog_code && ` · Catálogo: ${asset.catalog_code}`}</small>
                    <small>{asset.kind === 'rack' ? `${asset.slot_count ?? asset.capacity ?? 0} U` : asset.kind === 'cto' ? `CTO ${asset.cto_capacity ?? 0}` : `${asset.capacity ?? '—'} capacidade`}{asset.slot ? ` · slot ${asset.slot}` : ''}</small></div>
                  <span className="pop-port-count">{portsOf(asset.id).length} portas</span>
                  <div className="pop-record-actions">
                    <button type="button" className="inv-secondary" onClick={() => { setSelectedAssetId(asset.id); setTab('portas'); }}>Ver portas</button>
                    {canEditEquipment && <button type="button" className="inv-secondary" onClick={() => editEquipmentIdentity(asset)}
                      aria-label={`Editar equipamento ${asset.code}`}><Pencil size={14} /> Editar</button>}
                    <button type="button" className="plain-button" title="Arquivar na lixeira" aria-label={`Excluir ${asset.code}`}
                      onClick={() => setArchiveTarget({ entity: 'assets', id: asset.id, code: asset.code, name: asset.name || asset.code })}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                </article>;
              })}
              {!filteredAssets.length && <p className="pop-muted">Nenhum equipamento para exibir.</p>}
            </div>
          </div>}

          {tab === 'portas' && <div className="pop-panel">
            <div className="pop-section-head"><div><h2>Portas de {selectedAsset?.code ?? 'equipamento'}</h2><p>{selectedAsset ? `${selectedAsset.vendor ?? ''} ${selectedAsset.model ?? ''} · ${selectedPorts.length} portas` : 'Selecione um equipamento.'}</p></div>
              <button type="button" className="inv-primary" onClick={() => {
                if (!selectedAsset || allowedPortKinds.length === 0) return;
                const first = allowedPortKinds[0] ?? 'optical';
                setPortForm({ asset_id: String(selectedAsset.id), label: '', kind: first, direction: selectedAsset.kind === 'ont' ? 'in' : first === 'pon' ? 'out' : 'in', notes: '' });
                setPortOpen(true);
              }} disabled={!selectedAsset || allowedPortKinds.length === 0}><Plus size={16} /> Nova porta</button></div>
            {selectedAsset && canEditEquipment && <button type="button" className="inv-secondary"
              onClick={() => editEquipmentIdentity(selectedAsset)}><Pencil size={14} /> Editar equipamento</button>}
            {selectedAsset && <DioPanel data={data} siteId={siteId} assetId={selectedAsset.id}
              onReload={onReload} onFusions={onDioFusions} onTraceFiber={onTraceFiber} canEdit={canEditEquipment} />}
            {selectedAsset && <EquipmentPhoto template={photoFor(selectedAsset)}
              className="pop-equipment-photo-detail" alt={`Foto frontal · ${selectedAsset.vendor ?? ''} ${selectedAsset.model ?? selectedAsset.code}`} />}
            {selectedAsset && findNetworkPanel(selectedAsset) && <p className="pop-muted">Imagem frontal de referência. <NetworkPhotoReference panel={findNetworkPanel(selectedAsset)!} /></p>}
            {selectedAsset && findAuxiliaryPanel(selectedAsset) && <p className="pop-muted">
              {photoFor(selectedAsset)?.has_image ? 'Foto cadastrada. ' : 'Ilustração de referência. '}
              <AuxiliaryPhotoReference panel={findAuxiliaryPanel(selectedAsset)!} /></p>}
            {selectedAsset && <div className="pop-detail-grid">
              <div className="pop-detail"><span>Fabricante</span><strong>{selectedAsset.vendor ?? '—'}</strong></div>
              <div className="pop-detail"><span>Modelo</span><strong>{selectedAsset.model ?? '—'}</strong></div>
              <div className="pop-detail"><span>Capacidade</span><strong>{selectedAsset.kind === 'rack' ? `${selectedAsset.slot_count ?? selectedAsset.capacity ?? 0} U` : selectedAsset.kind === 'cto' ? `${selectedAsset.cto_capacity ?? 0} saídas` : `${selectedAsset.capacity ?? '—'}`}</strong></div>
              <div className="pop-detail"><span>Posição</span><strong>{selectedAsset.slot ? `Slot ${selectedAsset.slot}` : selectedAsset.mount_id ? 'Montado' : 'Sem suporte'}</strong></div>
            </div>}
            <div className="pop-port-table">
              <div className="pop-table-head"><span>Rótulo</span><span>Tipo</span><span>Direção</span><span>Estado</span><span /></div>
              {selectedPorts.map((port) => {
                const connected = linkedPortIds.has(port.id);
                const served = data.services.some((service) => service.ont_port_id === port.id && service.active);
                const led = portLedState(leds, port);
                return <div className="pop-table-row" key={port.id}><span>{led && <PortLed state={led} label={port.label} portId={port.id} />} {port.label}{port.module_profile_label && <small className="port-module-summary"> · {port.module_profile_label}</small>}{port.catalog_code && <small> · Catálogo: {port.catalog_code}</small>}</span><span>{port.kind === 'pon' ? 'PON' : port.kind === 'ethernet' ? 'Ethernet' : 'Óptica'}</span>
                  <span>{port.direction === 'in' ? 'Entrada' : port.direction === 'out' ? 'Saída' : '—'}</span>
                  <span className={served ? 'tech-in-use' : connected ? 'tech-connected' : ''}>{served ? 'Serviço ativo' : connected ? 'Conectada' : 'Livre'}</span>
                  <span className="pop-port-actions">{canConfigurePorts && <button type="button" className="plain-button" onClick={() => setDetailPort(port.id)}>Detalhes</button>}{port.kind === 'ethernet' ? <span className="pop-muted">Ethernet</span>
                                      : port.direction === 'out' || port.kind === 'pon'
                                        ? <button type="button" className="plain-button" onClick={() => {
                                            setLinkForm({ upstream_port_id: String(port.id), downstream_port_id: '', kind: 'fiber', fiber_id: '', notes: '' });
                                            setTab('conexoes');
                                          }}>Vincular</button>
                                        : <span className="pop-muted">Entrada</span>}</span></div>;
              })}
              {!selectedPorts.length && selectedAsset && <MissingPortsNotice kind={selectedAsset.kind}
                vendor={selectedAsset.vendor} model={selectedAsset.model} capacity={selectedAsset.capacity} ctoCapacity={selectedAsset.cto_capacity}
                template={data.equipment_templates.find(t=>t.id===selectedAsset.template_id)}
                canEdit={canEditEquipment} onReview={()=>editEquipmentIdentity(selectedAsset)}/>}
            </div>
            {portOpen && selectedAsset && <form className="pop-modal" onSubmit={submitPort}>
              <div className="pop-modal-head"><div><h3>Nova porta</h3><p>{selectedAsset.code}</p></div><button type="button" className="plain-button" onClick={() => setPortOpen(false)} aria-label="Fechar"><X size={18} /></button></div>
              <div className="pop-form-grid">
                <label>Equipamento<select name="asset_id" value={portForm.asset_id} onChange={(event) => setPortForm({ ...portForm, asset_id: event.target.value })}>
                  {popAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.code}</option>)}
                </select></label>
                <label>Rótulo<input name="label" required maxLength={80} placeholder="0/1/0, IN 1, ETH 1" /></label>
                <label>Tipo<select name="kind" value={portForm.kind} onChange={(event) => setPortForm({ ...portForm, kind: event.target.value as Port['kind'], direction: event.target.value === 'pon' ? 'out' : selectedAsset?.kind === 'ont' && event.target.value === 'optical' ? 'in' : portForm.direction })}>
                  {allowedPortKinds.map((kind) => <option key={kind} value={kind}>{kind === 'pon' ? 'PON (OLT)' : kind === 'ethernet' ? 'Ethernet' : 'Óptica'}</option>)}
                </select></label>
                <label>Código de catálogo<input readOnly placeholder="Não definido"
                  value={resolveCatalogCode(data, portForm.kind) ?? ''} /></label>
                <label>Direção<select name="direction" value={portForm.direction} onChange={(event) => setPortForm({ ...portForm, direction: event.target.value as 'in' | 'out' })} disabled={(selectedAsset?.kind === 'ont' && portForm.kind === 'optical') || portForm.kind === 'pon'}>
                  <option value="out">Saída</option><option value="in">Entrada</option>
                </select></label>
              </div>
              <label>Documentação<textarea name="notes" rows={2} value={portForm.notes} onChange={(event) => setPortForm({ ...portForm, notes: event.target.value })} /></label>
              {failure && <p className="pop-error" role="alert">{failure}</p>}
              <div className="pop-form-actions"><button type="button" className="inv-secondary" onClick={() => setPortOpen(false)}>Cancelar</button>
                <button className="inv-primary" type="submit" disabled={pending}><Save size={16} /> {pending ? 'Salvando…' : 'Criar porta'}</button></div>
            </form>}
          </div>}

          {tab === 'conexoes' && <div className="pop-panel">
            <div className="pop-section-head"><div><h2>Conexões ópticas e Ethernet</h2><p>Vincule portas da OLT ao DIO e do DIO às fibras, CTOs, splitters e ONUs.</p></div>
              <button type="button" className="inv-primary" onClick={() => setLinkForm({ upstream_port_id: '', downstream_port_id: '', kind: 'fiber', fiber_id: '', notes: '' })}><Plus size={16} /> Nova conexão</button></div>
            <div className="pop-link-builder">
              <div className="pop-field"><span>Tipo de ligação</span><select value={linkForm.kind} onChange={(event) => setLinkForm({ ...linkForm, kind: event.target.value as LinkForm['kind'], upstream_port_id: '', downstream_port_id: '', fiber_id: '', cord_template_id: '' })}>
                <option value="cord">Cordão óptico OLT → DIO/ODF</option><option value="fiber">Fibra / cabo</option><option value="patch">Emenda / jumper</option><option value="split">Divisão interna</option>
              </select></div>
              <div className="pop-field"><span>Porta upstream<small>Saída / PON</small></span><select name="upstream_port_id" value={linkForm.upstream_port_id} onChange={(event) => setLinkForm({ ...linkForm, upstream_port_id: event.target.value, downstream_port_id: '', cord_template_id: '' })}>
                <option value="">Selecione</option>{linkForm.kind === 'cord'
                  ? cordFrom.map(port => <option key={port.id} value={port.id}>{portLabel(port, data)}</option>)
                  : linkForm.kind === 'split'
                  ? splitUpstream.map((port) => <option key={port.id} value={port.id}>{portLabel(port, data)}</option>)
                  : linkForm.kind === 'patch'
                    ? patchUpstream.map((port) => <option key={port.id} value={port.id}>{portLabel(port, data)}</option>)
                    : fiberUpstream.map(({ port, asset }) => <option key={port.id} value={port.id}>{portLabel(port, data)} · {asset?.code}</option>)}
              </select></div>
              <div className="pop-field"><span>Porta downstream<small>Entrada / PON</small></span><select name="downstream_port_id" value={linkForm.downstream_port_id} onChange={(event) => setLinkForm({ ...linkForm, downstream_port_id: event.target.value, cord_template_id: '' })}>
                <option value="">Selecione</option>{linkForm.kind === 'cord'
                  ? cordTo.map(port => <option key={port.id} value={port.id}>{portLabel(port, data)}</option>)
                  : linkForm.kind === 'split'
                  ? splitDownstream.map((port) => <option key={port.id} value={port.id}>{portLabel(port, data)}</option>)
                  : linkForm.kind === 'patch'
                    ? patchDownstream.map((port) => <option key={port.id} value={port.id}>{portLabel(port, data)}</option>)
                    : fiberDownstream.map(({ port, asset }) => <option key={port.id} value={port.id}>{portLabel(port, data)} · {asset?.code}</option>)}
              </select></div>
              {linkForm.kind === 'cord' ? <label className="pop-field"><span>Modelo do cordão</span>
                <select value={linkForm.cord_template_id ?? ''} onChange={event => setLinkForm({ ...linkForm, cord_template_id: event.target.value })}>
                  <option value="">Selecione</option>{cordModels.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
                </select></label> : <div className="pop-field"><span>Fibra<small>Obrigatória para fibra</small></span><select name="fiber_id" value={linkForm.fiber_id} onChange={(event) => setLinkForm({ ...linkForm, fiber_id: event.target.value })} disabled={linkForm.kind !== 'fiber'}>
                <option value="">Sem fibra</option>{freeFibers.map((fiber) => { const cable = data.cables.find(({ id }) => id === fiber.cable_id); return <option key={fiber.id} value={fiber.id}>{cable?.code ?? `Cabo ${fiber.cable_id}`} · fibra {fiber.strand}</option>; })}
              </select></div>}
            </div>
            {linkForm.kind === 'cord' && <p className="pop-muted">{!cordTo.length
              ? 'Cadastre uma entrada óptica livre em um DIO ou ODF deste POP.'
              : !cordModels.length ? 'Nenhum cordão compatível. Confira módulos, conectores e os modelos padronizados do catálogo.'
              : 'Confira conectores, polimento, comprimento e polaridade nas duas pontas. O cadastro não verifica o equipamento físico.'}</p>}
            <label>Documentação<textarea name="notes" rows={2} value={linkForm.notes} onChange={(event) => setLinkForm({ ...linkForm, notes: event.target.value })} /></label>
            {failure && <p className="pop-error" role="alert">{failure}</p>}
            <div className="pop-form-actions"><button type="button" className="inv-secondary" onClick={() => setLinkForm({ upstream_port_id: '', downstream_port_id: '', kind: 'fiber', fiber_id: '', notes: '' })}>Limpar</button>
              <button className="inv-primary" type="button" disabled={pending} onClick={() => { void submitLink(); }}><Save size={16} /> {pending ? 'Salvando…' : 'Registrar conexão'}</button></div>
            <div className="pop-section-head"><div><h2>Conexões registradas</h2><p>{popLinks.length} {popLinks.length === 1 ? 'ligação' : 'ligações'} neste POP</p></div></div>
            <div className="pop-links-list">
              {popLinks.map((link) => {
                const upstreamPort = data.ports.find((port) => port.id === link.upstream_port_id);
                const downstreamPort = data.ports.find((port) => port.id === link.downstream_port_id);
                const upstream = portAsset(data, link.upstream_port_id);
                const downstream = portAsset(data, link.downstream_port_id);
                const fiber = link.fiber_id ? data.fibers.find((item) => item.id === link.fiber_id) : null;
                const cable = fiber ? data.cables.find((item) => item.id === fiber.cable_id) : null;
                const detail = link.cord_model_name ?? (link.kind === 'fiber'
                  ? `Fibra · ${cable?.code ?? 'cabo'}${fiber ? ` · fibra ${fiber.strand}` : ''}`
                  : link.kind === 'split' ? 'Divisão interna' : 'Emenda / jumper');
                return <div className="pop-link-row" key={link.id}>
                  <span className="pop-link-end"><strong>{upstreamPort?.label ?? '—'}</strong><small>{upstream?.code ?? '—'}</small></span>
                  <span className="pop-link-arrow">{link.kind === 'split' ? '↳' : '→'}</span>
                  <span className="pop-link-end"><strong>{downstreamPort?.label ?? '—'}</strong><small>{downstream?.code ?? '—'}</small></span>
                  <span className="pop-link-kind">{detail}</span>
                  <button type="button" className="plain-button" aria-label="Remover conexão" onClick={() => { void removeLink(link.id); }}><Trash2 size={15} /></button>
                </div>;
              })}
              {!popLinks.length && <p className="pop-muted">Nenhuma conexão registrada neste POP.</p>}
            </div>
          </div>}

          {tab === 'caminho' && <div className="pop-panel">
            <div className="pop-section-head"><div><h2>Rastreamento do caminho</h2><p>Da porta PON da OLT até a ONU do cliente, incluindo divisões internas.</p></div></div>
            <div className="pop-field pop-field-inline"><span>Porta inicial</span><select value={traceStart} onChange={(event) => setTraceStart(event.target.value)}>
              <option value="">Selecione uma porta PON</option>{data.ports.filter((port) => port.kind === 'pon').map((port) => <option key={port.id} value={port.id}>{portLabel(port, data)}</option>)}
            </select></div>
            {path && <>
              <p className={path.complete ? 'pop-success' : 'pop-warning'} role="status">{path.complete ? 'Caminho completo até a ONU.' : 'Caminho parcial: a porta PON ainda não alcançou uma ONU.'}</p>
              <ol className="pop-path">
                {path.steps.map((step, index) => <li key={`${step.port.id}-${index}`}>
                  <span className="pop-path-node">{index + 1}</span>
                  <div><strong>{step.asset.code}</strong><small>{step.asset.vendor ?? '—'} {step.asset.model ?? ''} · {step.port.label}</small>
                    {step.link && <small>{step.link.kind === 'fiber' ? `Fibra · ${step.cable?.code ?? 'cabo'}` : step.link.kind === 'split' ? 'Divisão interna' : 'Emenda / jumper'}</small>}</div>
                </li>)}
              </ol>
            </>}
          </div>}
        </main>
      </div>

      {equipmentOpen && <dialog className="pop-modal" ref={equipmentDialog} aria-labelledby="pop-equipment-title"
        onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
        onCancel={(event) => { event.preventDefault(); closeEquipment(); }}>
        <header className="pop-modal-head" onPointerDown={gripEquipmentDialog} onPointerMove={moveEquipmentDialog}
          onLostPointerCapture={() => { dialogDrag.current = null; }}>
          <div><h3 id="pop-equipment-title">Novo equipamento</h3><p>Cadastre fabricante, modelo, slots, capacidade e suporte.</p></div>
          <button type="button" className="plain-button" onClick={closeEquipment} aria-label="Fechar"><X size={18} /></button>
        </header>
        <form onSubmit={submitEquipment}>
          <div className="pop-modal-body">
            <div className="pop-form-grid">
              <label>Código<input name="code" aria-label="Código" required={!hasAutomaticCode(equipment.kind)} maxLength={80} defaultValue={equipment.code}
                placeholder={hasAutomaticCode(equipment.kind) ? 'Gerado ao salvar se ficar vazio' : 'Identificador único da unidade'} />
                <small>Individual por equipamento; o código de catálogo pode se repetir.</small></label>
              <label>Nome<input name="name" required maxLength={180} defaultValue={equipment.name} placeholder="Descrição técnica" /></label>
              <label>Categoria<select value={equipment.kind} onChange={(event) => chooseKind(event.target.value as AssetKind)}>
                {KINDS.map(({ kind, label }) => <option key={kind} value={kind}>{label}</option>)}
              </select></label>
              {equipment.kind === 'olt' ? <OltCatalogPicker templates={data.equipment_templates} templateId={equipment.templateId}
                onChoose={chooseTemplate} /> : <>
              <label>Buscar modelo<input value={modelQuery} onChange={event => setModelQuery(event.target.value)}
                placeholder="Código, fabricante ou modelo" /></label>
              <label>Modelo do catálogo<select value={equipment.templateId} onChange={(event) => chooseTemplate(event.target.value)}>
                <option value="">Cadastro manual</option>
                {data.equipment_templates.filter((template) => template.kind === equipment.kind && (String(template.id) === equipment.templateId || matchesModel(template, modelQuery))).map((template) => <option key={template.id} value={template.id}>{template.code ? `${template.code} · ` : ''}{template.name}</option>)}
              </select></label></>}
              {(equipment.kind === 'switch' || equipment.kind === 'router') && !equipment.templateId &&
                <NetworkPanelPicker key={equipment.kind} kind={equipment.kind} selected={findNetworkPanel(equipment)}
                  onChoose={profile=>setEquipment(current=>({...current,vendor:profile?.vendor??'',model:profile?.model??'',
                    rackHeight:profile?.units?.toString()??'',templateId:''}))} />}
              <label>Código de catálogo<input readOnly placeholder="Não definido"
                value={resolveCatalogCode(data, equipment.kind, data.equipment_templates.find(
                  (template) => template.id === Number(equipment.templateId),
                )?.code) ?? ''} /></label>
              <label>Fabricante<input name="vendor" maxLength={180} readOnly={equipment.kind === 'olt' && Boolean(equipment.templateId)} value={equipment.vendor} onChange={(event) => setEquipment({ ...equipment, vendor: event.target.value })} /></label>
              <label>Modelo<input name="model" maxLength={180} readOnly={equipment.kind === 'olt' && Boolean(equipment.templateId)} value={equipment.model} onChange={(event) => setEquipment({ ...equipment, model: event.target.value })} /></label>
              <label>IP de gerenciamento<input name="ipAddress" maxLength={45} defaultValue={equipment.ipAddress} /></label>
              <label>Número de série<input name="serial" maxLength={80} defaultValue={equipment.serial} /></label>
              {equipment.kind === 'rack' ? <>
                <label>Nº de posições (U)<input name="slotCount" type="number" min={1} max={60} required value={equipment.slotCount} onChange={(event) => setEquipment({ ...equipment, slotCount: event.target.value, capacity: event.target.value })} /></label>
                <label>Capacidade<input value={equipment.capacity} readOnly /></label>
              </> : equipment.kind === 'cto' ? <>
                <label>Capacidade de saídas (CTO)<input name="ctoCapacity" type="number" min={1} max={256} placeholder="Se conhecida" readOnly={Boolean(equipment.templateId)} value={equipment.ctoCapacity} onChange={(event) => setEquipment({ ...equipment, ctoCapacity: event.target.value })} /></label>
                <label>Suporte<select name="mount" value={equipment.mountId} onChange={(event) => setEquipment({ ...equipment, mountId: event.target.value, slot: '' })}>
                  <option value="">Nenhum</option>{mountAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.code} ({asset.kind})</option>)}
                </select></label>
              </> : <>
                <label>{equipment.kind==='dio'?'Capacidade física (FO)':'Capacidade'}<input name="capacity" type="number" min={1} max={equipment.kind==='dio'?144:256} value={equipment.capacity} onChange={(event) => setEquipment({ ...equipment, capacity: event.target.value })} /></label>
                <label>Suporte<select name="mount" value={equipment.mountId} onChange={(event) => setEquipment({ ...equipment, mountId: event.target.value, slot: '' })}>
                  <option value="">Nenhum</option>{mountAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.code} ({asset.kind})</option>)}
                </select></label>
                {['olt','switch','router'].includes(equipment.kind) && <label>Altura no rack (U)<input name="rackHeight" type="number" min={1} max={60}
                  value={equipment.rackHeight} required={equipment.kind==='olt' && mountAsset?.kind === 'rack'}
                  readOnly={Boolean(data.equipment_templates.find(t => t.id === Number(equipment.templateId))?.rack_height_u)}
                  onChange={event => setEquipment({ ...equipment, rackHeight: event.target.value })} /></label>}
                {equipment.mountId && data.assets.find(({ id }) => id === Number(equipment.mountId))?.kind === 'rack'
                  ? <label>Slot no rack (U inicial)<input name="slot" type="number" min={1} max={Math.max(1, (mountAsset?.slot_count ?? mountAsset?.capacity ?? 24) - (Number(equipment.rackHeight) || 1) + 1)} required value={equipment.slot} onChange={(event) => setEquipment({ ...equipment, slot: event.target.value })} /></label>
                  : <label>Slot<input name="slot" type="number" min={1} max={60} value={equipment.slot} onChange={(event) => setEquipment({ ...equipment, slot: event.target.value })} disabled /></label>}
              </>}
            </div>
            {equipment.kind !== 'rack' && equipment.kind !== 'cto' && <p className="pop-muted">Escolha o suporte compatível com a categoria: rack, CTO ou poste.</p>}
            <AutomaticPortFields kind={equipment.kind} vendor={equipment.vendor} model={equipment.model}
              template={data.equipment_templates.find(t=>t.id===Number(equipment.templateId))}
              capacity={Number(equipment.capacity)||null} ctoCapacity={Number(equipment.ctoCapacity)||null}/>
            <label>Documentação<textarea name="notes" rows={2} defaultValue={equipment.notes} /></label>
            {failure && <p className="pop-error" role="alert">{failure}</p>}
            {duplicateAsset && canEditEquipment && <button type="button" className="inv-secondary"
              onClick={() => editEquipmentIdentity(duplicateAsset)}><Pencil size={14} /> Editar cadastro existente · {duplicateAsset.code}</button>}
          </div>
          <div className="pop-form-actions"><button type="button" className="inv-secondary" onClick={closeEquipment}>Cancelar</button>
            <button className="inv-primary" type="submit" disabled={pending}><Save size={16} /> {pending ? 'Salvando…' : 'Cadastrar equipamento'}</button></div>
        </form>
      </dialog>}
      {editingAsset && <EquipmentIdentityEditor key={editingAsset.id} asset={editingAsset}
        template={data.equipment_templates.find(t=>t.id===editingAsset.template_id)} existingCount={portsOf(editingAsset.id).length}
        onClose={() => setEditingAsset(null)} onSaved={async () => {
          await reload();
          setEditingAsset(null);
          setNotice('Dados do equipamento atualizados.');
        }} />}
      {archiveTarget && <ArchiveDialog target={archiveTarget} onClose={() => setArchiveTarget(null)} onArchived={() => {
        const { id } = archiveTarget;
        setArchiveTarget(null);
        if (selectedAssetId === id) setSelectedAssetId(null);
        if (activeRackId === id) setActiveRackId(null);
        void reload().then(() => setNotice('Registro arquivado na lixeira.'));
      }} />}
      {detailPort !== null && <PortDetail inventory={data} key={detailPort} portId={detailPort}
        onClose={() => setDetailPort(null)} onSaved={() => { void reload(); }} />}
    </section>
  );
}
