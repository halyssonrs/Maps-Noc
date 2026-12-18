import {FlowPulses} from './RackFlow';
import { duplexBranches, type Flow } from './rackFlowModel';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Cable, Check, Server, X } from 'lucide-react';
import { EquipmentPhoto, type EquipmentPhotoLookup } from './EquipmentPhoto';
import { inventoryTitles, matchesModel, requestInventory, type Asset, type Inventory, type Port } from './inventory';
import { PortLed, portLedState, portHasTraffic, ledLabels, type PortLeds } from './PortLed';
import { RackCableEnds, type RackEndpointPosition } from './RackCableEnds';
import { describeRackCable } from './rackInspection';
import { dioPosition, isOpticalDio } from './dioTopology';
import { cableEndpoint, cordCompatible, hasCopperModule, isCableModel } from './cabling';
import { rackPortPair, isRackInternalPassThrough, type RackMedium } from './rackPortCompatibility';

type Device = { asset: Asset; unit: number | null; height: number };
type Anchor = { x: number; y: number };
type Medium = RackMedium;

export function RackWiring({ data, devices, front, photoFor, onReload, leds, onConfigureModule, flows, animate, onFlow, onDioPorts, placement, onTracePort }: {
  onTracePort?: (portId: number) => void;
  placement?: (id: number) => RackEndpointPosition | null | undefined;
  onDioPorts?: (id: number) => void;
  data: Inventory; devices: Device[]; leds: PortLeds; flows?:Map<number,Flow>; animate?:boolean; onFlow?:(id:number)=>void; onConfigureModule?: (id: number) => void; front: boolean; photoFor: EquipmentPhotoLookup; onReload: () => Promise<void>;
}) {
  const board = useRef<HTMLDivElement>(null);
  const [anchors, setAnchors] = useState<{ width: number; points: Map<number, Anchor> }>({ width: 0, points: new Map() });
  const [medium, setMedium] = useState<Medium>('optical');
  const [modelId, setModelId] = useState('');
  const [modelQuery, setModelQuery] = useState('');
  const [fromId, setFromId] = useState<number | null>(null);
  const [rxId, setRxId] = useState('');
  const [toId, setToId] = useState<number | null>(null);
  const [inspectedId, setInspectedId] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [pending, setPending] = useState(false);
  const saveLock = useRef(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const portById = useMemo(() => new Map(data.ports.map(p => [p.id, p])), [data.ports]);
  const assetById = useMemo(() => new Map(data.assets.map(a => [a.id, a])), [data.assets]);
  const visible = useMemo(() => new Set(devices.map(d => d.asset.id)), [devices]);
  const portsByDevice = useMemo(() => {
    const byDevice = new Map<number, Port[]>();
    for (const port of data.ports) {
      if (!visible.has(port.asset_id) || port.editor_fiber_id != null) continue;
      const ports = byDevice.get(port.asset_id) ?? [];
      ports.push(port);
      byDevice.set(port.asset_id, ports);
    }
    for (const ports of byDevice.values()) ports.sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { numeric: true }));
    return byDevice;
  }, [data.ports, visible]);
  const shownPorts = new Set([...portsByDevice.values()].flatMap(ports => ports.map(p => p.id)));
  const physicalLinks = useMemo(() => data.links.filter(link => {
    const up=portById.get(link.upstream_port_id), down=portById.get(link.downstream_port_id);
    return !isRackInternalPassThrough(link.kind,up,down,up&&assetById.get(up.asset_id));
  }), [data.links, portById, assetById]);
  const rackLinks = physicalLinks.filter(link => link.kind !== 'split' &&
    (shownPorts.has(link.upstream_port_id) || shownPorts.has(link.downstream_port_id)));
  const drawable = rackLinks.filter(link => shownPorts.has(link.upstream_port_id) && shownPorts.has(link.downstream_port_id));
  const occupied = useMemo(() => new Set(physicalLinks.flatMap(link => [link.upstream_port_id, link.downstream_port_id, link.secondary_dio_port_id ?? -1])), [physicalLinks]);
  const models = data.equipment_templates.filter(t => isCableModel(t,medium));
  const from = fromId == null ? undefined : portById.get(fromId);
  const to = toId == null ? undefined : portById.get(toId);
  const inspected = inspectedId == null ? undefined : portById.get(inspectedId);
  const inspectedLinks = rackLinks.filter(link => link.upstream_port_id === inspectedId || link.downstream_port_id === inspectedId || link.secondary_dio_port_id === inspectedId);
  const label = (port?: Port) => port ? `${assetById.get(port.asset_id)?.code ?? 'Equipamento'} · ${port.label}` : '—';
  const candidates = models.filter(item=>!from||cordCompatible(from,to,item));
  const model = candidates.find(t => String(t.id) === modelId);
  const filteredModels = candidates.filter(item => item.id === model?.id || matchesModel(item, modelQuery));
  const legacyCopper = medium==='ethernet' && models.length===0;
  function pair(a: Port, b: Port): [Port, Port] | undefined {
    const physical=rackPortPair(a,b,assetById.get(a.asset_id),assetById.get(b.asset_id),medium);
    if(!physical)return;
    return (legacyCopper?cordCompatible(a,b,undefined):models.some(m=>cordCompatible(a,b,m))) ? physical : undefined;
  }
  const selected = from && to && pair(from, to);
  const isPanel = (port: Port) => ['dio','odf'].includes(assetById.get(port.asset_id)?.kind ?? '');
  const panel = from && to ? isPanel(from) ? from : isPanel(to) ? to : undefined : undefined;
  const active = panel?.id === from?.id ? to : from;
  const duplex = model?.cabling?.form === 'DUPLEX' && Boolean(panel);
  const configured = legacyCopper || Boolean(model);
  const freePorts = [...portsByDevice.values()].flat().filter(port => !occupied.has(port.id));
  function compatibleRx(panelPort: Port, activePort: Port, cord: typeof model) {
    if (cord?.cabling?.form !== 'DUPLEX' || isPanel(activePort) || !dioPosition(panelPort)) return [];
    return freePorts.filter(port =>
      port.asset_id === panelPort.asset_id && port.direction === panelPort.direction
      && Boolean(dioPosition(port)) && dioPosition(port) !== dioPosition(panelPort)
      && cableEndpoint(port).connector === cableEndpoint(panelPort).connector
      && cordCompatible(activePort, port, cord));
  }
  const rxOptions = panel && active ? compatibleRx(panel, active, model) : [];
  const rx = rxOptions.find(port => String(port.id) === rxId);
  const canStart = (port: Port) => !cableEndpoint(port).issue && freePorts.some(other => rackPortPair(port,other,assetById.get(port.asset_id),assetById.get(other.asset_id),medium));
  const canSave = Boolean(configured && from && to && selected && cordCompatible(from,to,model) && shownPorts.has(from.id) && shownPorts.has(to.id)
    && !occupied.has(from.id) && !occupied.has(to.id) && (!duplex || Boolean(rx)));

  useLayoutEffect(() => {
    const el = board.current;
    if (!el) return;
    function measure() {
      if (!el) return;
      const box = el.getBoundingClientRect();
      const points = new Map<number, Anchor>();
      el.querySelectorAll<HTMLElement>('[data-rack-jack]').forEach(jack => {
        const rect = jack.getBoundingClientRect();
        points.set(Number(jack.dataset.rackJack), { x: rect.right - box.left, y: rect.top + rect.height / 2 - box.top });
      });
      setAnchors({ width: box.width, points });
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.querySelectorAll('.rack-wire-device').forEach(device => observer.observe(device));
    return () => observer.disconnect();
  }, [portsByDevice, front]);

  function cablePath(a: number, z: number, lane: number) {
    const first = anchors.points.get(a), last = anchors.points.get(z);
    if (!first || !last) return '';
    const rail = anchors.width - 12 - lane % 10 * 5;
    const pivot = (first.y + last.y) / 2;
    return `M ${first.x} ${first.y} C ${rail} ${first.y}, ${rail} ${first.y}, ${rail} ${pivot}
            C ${rail} ${last.y}, ${rail} ${last.y}, ${last.x} ${last.y}`;
  }

  function reset() { setFromId(null); setToId(null); setRxId(''); setNotes(''); }

  function selectPort(port: Port) {
    setInspectedId(port.id);
    setRxId('');
    setFailure('');
    setMessage('');
    if (occupied.has(port.id)) return;
    const issue=cableEndpoint(port).issue; if(issue){setFailure(issue);return;}
    if (!from && medium !== 'ethernet' && hasCopperModule(port)) {
      setMedium('ethernet'); setModelId(''); setModelQuery('');
      setFromId(port.id); setToId(null);
      return;
    }
    if (!from && canStart(port)) { setFromId(port.id); setToId(null); setModelQuery(''); if(model&&!cordCompatible(port,undefined,model))setModelId(''); return; }
    if (port.id === fromId) { reset(); return; }
    if (from && !occupied.has(from.id) && pair(from, port)) {
      setToId(port.id);
      setModelQuery('');
      const nextPanel = isPanel(from) ? from : isPanel(port) ? port : undefined;
      const nextActive = nextPanel === from ? port : from;
      const current = model && cordCompatible(from, port, model) ? model : undefined;
      if (medium === 'optical' && nextPanel && assetById.get(nextActive.asset_id)?.kind === 'switch'
          && cableEndpoint(nextPanel).connector && cableEndpoint(nextActive).connector) {
        const options = models.filter(item => cordCompatible(from, port, item));
        const suggested = current ?? (options.length === 1 ? options[0] : undefined);
        setModelId(suggested ? String(suggested.id) : '');
        const positions = compatibleRx(nextPanel, nextActive, suggested);
        if (positions.length === 1) setRxId(String(positions[0].id));
      } else if (medium === 'ethernet' && (hasCopperModule(from) || hasCopperModule(port))) {
        const options = models.filter(item => cordCompatible(from, port, item))
          .sort((a, b) => (a.cabling?.speed ?? Infinity) - (b.cabling?.speed ?? Infinity));
        const best = options[0];
        const suggested = current ?? (best && best.cabling?.speed !== options[1]?.cabling?.speed ? best : undefined);
        setModelId(suggested ? String(suggested.id) : '');
      } else if (model && !current) setModelId('');
      return;
    }
    if(from)setToId(null);
    setFailure(from
      ? 'Essa porta não é compatível com a outra ponta ou não há cabo comprovado. Confira módulos, conectores e mídia.'
      : 'Não há outra porta livre compatível com essa ponta. Confira o tipo de cabo e as portas cadastradas.');
  }

  async function save() {
    if (saveLock.current || !canSave || !selected || !from) return;
    saveLock.current = true;
    setPending(true);
    setFailure('');
    setMessage('');
    try {
      await requestInventory('/rack-links', { method: 'POST', body: JSON.stringify({
        kind: 'patch', upstream_port_id: selected[0].id, downstream_port_id: selected[1].id,
        cord_template_id: model?.id ?? null, secondary_dio_port_id: rx?.id ?? null, fiber_id: null, notes: notes.trim(),
      }) });
      reset();
      setModelId('');
      setInspectedId(from.id);
      try {
        await onReload();
        setMessage('Ligação registrada no inventário.');
      } catch {
        setMessage('Ligação salva. Use Atualizar antes de registrar outra ligação.');
      }
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível registrar a ligação.');
    } finally { saveLock.current = false; setPending(false); }
  }

  const preview = from && to && canSave ? cablePath(from.id, to.id, drawable.length) : '';
  const rxPreview = preview && duplex && active && rx ? cablePath(active.id, rx.id, drawable.length + 1) : '';
  const palette = drawable.map((link, i) => {
    const rx = link.secondary_dio_port_id == null ? undefined : portById.get(link.secondary_dio_port_id);
    const activeId = rx?.asset_id === portById.get(link.upstream_port_id)?.asset_id ? link.downstream_port_id : link.upstream_port_id;
    return { link, path: cablePath(link.upstream_port_id, link.downstream_port_id, i),
      activeId, rxPath: rx ? cablePath(activeId, rx.id, i + 1) : '' };
  });
  return <section className="rack-wiring" aria-label="Editor de cabeamento do rack">
    <header className="rack-wire-title">
      <div><h3><Cable size={18} /> Cabeamento do rack</h3>
      <p>Clique em duas portas compatíveis; o catálogo filtra automaticamente os cabos. Interfaces de rede compatíveis, servidores, equipamentos e painéis; PON somente para entrada óptica FTTH.</p></div>
      <span>{drawable.length} {drawable.length === 1 ? 'ligação nesta face' : 'ligações nesta face'}</span>
    </header>
    <div className="rack-wire-tools">
      <label>Tipo de cabo<select value={medium} disabled={pending} onChange={e => {
        setMedium(e.target.value as Medium); setModelId(''); setModelQuery(''); reset(); setFailure(''); setMessage('');
      }}>
        <option value="optical">Cordão óptico</option><option value="ethernet">Cabo Ethernet</option>
      </select></label>
      {!legacyCopper && <><label>Buscar modelo<input value={modelQuery} onChange={e => setModelQuery(e.target.value)}
        placeholder="Ex.: SC-APC ou LC-UPC" /></label>
      <label>Modelo do cordão<select value={model?modelId:''} disabled={pending} onChange={e => {
        setModelId(e.target.value); setRxId(''); setFailure(''); setMessage('');
      }}>
        <option value="">Selecione no catálogo</option>
        {filteredModels.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label></>}
    </div>
    {from && !candidates.length && !legacyCopper && <p className="rack-wire-note" role="status">Nenhum cabo compatível com a seleção. Confirme o módulo e o conector das duas pontas.</p>}
    {medium==='optical' && from && !cableEndpoint(from).module && !cableEndpoint(from).connector && <small>Porta sem dados ópticos completos: compatibilidade não comprovada. Confira a ficha física.</small>}
    {medium === 'optical' && !models.length && <p className="rack-wire-note">O catálogo ainda não tem cordões ópticos. Verifique se a migração 034 está aplicada.</p>}
    {<p className="rack-wire-note" role="status">{!from ? '1. Clique em uma porta livre destacada.' :
      !to ? '2. Clique na porta compatível da outra ponta.' : configured?'3. Revise as pontas e confirme o registro.':'3. Selecione um cabo compatível para confirmar.'}</p>}
    {devices.length ? <div className="rack-wire-board" ref={board}>
      <ul className="rack-wire-chassis" aria-label={front ? 'Equipamentos na frente' : 'Equipamentos na traseira'}>
        {devices.map(({ asset, unit, height }) => <li className="rack-wire-device" key={asset.id}>
          <span className="rack-wire-unit">U{unit?.toLocaleString('pt-BR')}<small>{height.toLocaleString('pt-BR')} U</small></span>
          <div className="rack-wire-device-body">
            <div className="rack-wire-device-title"><strong>{asset.code}</strong>
              <span>{[asset.vendor, asset.model].filter(Boolean).join(' ') || inventoryTitles[asset.kind]}</span></div>
            {front && <EquipmentPhoto template={photoFor(asset)} className="rack-wire-photo">
              <span className="rack-wire-panel-placeholder"><Server size={14} aria-hidden="true" /> Painel esquemático</span>
            </EquipmentPhoto>}
            <div className="rack-wire-ports">
              {(portsByDevice.get(asset.id) ?? []).map(port => {
                const used = occupied.has(port.id);
                const led = portLedState(leds, port);
                const ready = !used && (from ? Boolean(pair(from, port)) : hasCopperModule(port) || canStart(port));
                return <button type="button" className="rack-wire-port" key={port.id} disabled={pending}
                  aria-label={`${label(port)} · ${used ? 'vinculada' : 'sem vínculo'}`}
                  aria-pressed={port.id === fromId || port.id === toId || port.id === inspectedId}
                  data-ready={ready} data-used={used} onClick={() => selectPort(port)}>
                  <span aria-hidden="true" className="rack-wire-jack" data-rack-jack={port.id} data-rack-rj45={hasCopperModule(port) || undefined} />{port.label}{led && <PortLed state={led} label={port.label} portId={port.id} activity={Boolean(animate) && portHasTraffic(leds, port)} />}
                  <small>{hasCopperModule(port) ? (port.module_profile_label ?? 'Módulo RJ45 · cobre') : port.module_profile_label ?? (port.kind === 'pon' ? 'PON' : port.kind === 'optical' ? 'Óptica' : 'Ethernet')}</small>
                </button>;
              })}
              {onDioPorts && isOpticalDio(asset, portsByDevice.get(asset.id) ?? []) &&
                <button type="button" className="inv-secondary" onClick={() => onDioPorts(asset.id)}>Abrir posições do DIO</button>}
              {!portsByDevice.has(asset.id) && <small>Sem portas cadastradas</small>}
            </div>
          </div>
        </li>)}
      </ul>
      <svg className="rack-wire-paths" aria-hidden={onFlow?undefined:true}>
        {palette.filter(entry => entry.path).map(({ link, path, rxPath, activeId }) => {
          const flow=flows?.get(link.id);
          const branches = link.secondary_dio_port_id == null ? undefined : duplexBranches(flow, activeId === link.upstream_port_id);
          const selectedLink = [link.upstream_port_id, link.downstream_port_id, link.secondary_dio_port_id].includes(inspectedId);
          return <g key={link.id}><path d={path} data-wire-link={link.id} data-flow-state={flow?.state}
            data-active={selectedLink}/>
            {rxPath && <path d={rxPath} data-duplex-rx={link.id} data-flow-state={flow?.state} data-active={selectedLink}/>}
            <FlowPulses flow={branches?.tx ?? flow} d={path} enabled={Boolean(animate)}/>
            {rxPath && <FlowPulses flow={branches?.rx} d={rxPath} enabled={Boolean(animate)}/>}
            {flow&&onFlow&&<path d={path} data-flow-hit={link.id} role="button" tabIndex={0}
              aria-label={`Tráfego: ${flow.a} ↔ ${flow.b}`} onClick={()=>onFlow(link.id)}
              onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onFlow(link.id);}}}/>}</g>;
          })}
        {preview && <path data-wire-draft="true" d={preview} />}
        {rxPreview && <path data-wire-draft="true" data-duplex-rx-draft="true" d={rxPreview} />}
      </svg>
    </div> : <p className="rack-wire-note">Nenhum equipamento com posição nesta face do rack.</p>}
    {rackLinks.length > drawable.length && <p className="rack-wire-note">Ligações para outra face ou outro equipamento aparecem nos detalhes da porta, sem desenhar um trajeto presumido.</p>}
    {inspected && <div className="rack-wire-info">
      {onTracePort && inspected.kind !== 'ethernet' && !hasCopperModule(inspected) &&
        <button type="button" className="inv-secondary" onClick={() => onTracePort(inspected.id)}>Rastrear porta no mapa</button>}
      <strong>{label(inspected)}{hasCopperModule(inspected) ? ' · RJ45' : inspected.connector ? ` · ${inspected.connector}` : ''}</strong>
      {(['olt','switch','router','server','equipment'].includes(assetById.get(inspected.asset_id)?.kind ?? '') &&
        (inspected.kind === 'pon' || inspected.kind === 'optical')) && <>
        <p>{hasCopperModule(inspected) ? 'Módulo RJ45' : 'Módulo óptico'}: {inspected.module_profile_label ?? 'Não informado'}{inspected.module_part_number && ` · ${inspected.module_part_number}`}</p>
        {onConfigureModule && <button type="button" className="inv-secondary" onClick={() => onConfigureModule(inspected.id)}>Selecionar módulo óptico</button>}
      </>}
      {isPanel(inspected) && inspected.kind === 'optical' && onConfigureModule &&
        <button type="button" className="inv-secondary" onClick={() => onConfigureModule(inspected.id)}>Editar conector do DIO/ODF</button>}
      {isPanel(inspected) && inspected.kind === 'optical' && !cableEndpoint(inspected).connector &&
        <p>Informe o conector físico e o polimento para filtrar cordões de módulos configurados.</p>}
      {portLedState(leds, inspected) && <p>Estado Zabbix: {ledLabels[portLedState(leds, inspected)!]}{leds.mode === 'demo' ? ' (simulado)' : ''}</p>}
      {inspectedLinks.length ? <ul>{inspectedLinks.map(link => {
        const rx = link.secondary_dio_port_id == null ? undefined : portById.get(link.secondary_dio_port_id);
        const first = portById.get(link.upstream_port_id), last = portById.get(link.downstream_port_id);
        const peer = rx?.id === inspected.id ? (rx.asset_id === first?.asset_id ? last : first)
          : first?.id === inspected.id ? last : first;
        const incomplete = !rx && link.cord_template_id != null &&
          models.some(m => m.id === link.cord_template_id && m.cabling?.form === 'DUPLEX') &&
          Boolean(first && isPanel(first) || last && isPanel(last));
        return <li key={link.id}>{!placement && label(peer)}{incomplete && ' · Duplex antigo: RX não documentado'} {link.cord_model_name ?? (link.kind === 'fiber' ? 'Fibra cadastrada' : inspected.kind === 'ethernet' ? 'Cabo Ethernet' : 'Jumper registrado')}
          {placement && <RackCableEnds ends={describeRackCable(link, portById, assetById)} placement={placement} />}</li>;
      })}</ul> : <p>Sem ligação registrada.</p>}
    </div>}
    {from && <div className="rack-wire-confirm">
      <strong>{label(from)} → {label(to)}</strong>
      <p>{medium === 'optical' ? 'Confira conectores, polimento e polaridade.' : 'Confira os conectores e o meio das duas portas.'} O traçado no rack é esquemático.</p>
      {duplex && <><p>TX: {label(panel)}. {rx ? 'Confira a posição RX antes de salvar.' : 'Selecione uma segunda posição livre na mesma face para RX.'}</p>
        <label>Posição RX no DIO/ODF<select value={rx ? rxId : ''} disabled={pending || !rxOptions.length}
          onChange={e => { setRxId(e.target.value); setFailure(''); }}>
          <option value="">Selecione a segunda posição</option>
          {rxOptions.map(port => <option key={port.id} value={port.id}>{port.label}</option>)}
        </select></label>
        {!rxOptions.length && <p role="status">Não há segunda posição numerada livre com conector compatível na mesma face.</p>}
      </>}
      {from && to && panel && !cableEndpoint(panel).connector &&
        <p role="status">Selecione a porta do DIO/ODF e use Editar conector do DIO/ODF para registrar o conector real.</p>}
      <label>Documentação opcional<input value={notes} disabled={pending} maxLength={8000}
        onChange={e => setNotes(e.target.value)} placeholder="Ex.: comprimento ou identificação do cordão" /></label>
      <div><button type="button" className="inv-secondary" onClick={reset} disabled={pending}><X size={15} /> Limpar seleção</button>
        <button type="button" className="inv-primary" onClick={() => void save()} disabled={!canSave || pending}>
          <Check size={15} /> Confirmar ligação</button></div>
    </div>}
    {failure && <p className="pop-error" role="alert">{failure}</p>}
    {message && <p className="rack-wire-note" role="status">{message}</p>}
  </section>;
}
