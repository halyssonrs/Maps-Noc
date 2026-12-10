import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Cable, Check, Server, X } from 'lucide-react';
import { EquipmentPhoto, type EquipmentPhotoLookup } from './EquipmentPhoto';
import { inventoryTitles, matchesModel, requestInventory, type Asset, type Inventory, type Port } from './inventory';
import { opticalOltOutput } from './PopOltPanel';

type Device = { asset: Asset; unit: number | null; height: number };
type Anchor = { x: number; y: number };

export function RackWiring({ data, devices, front, photoFor, onReload }: {
  data: Inventory; devices: Device[]; front: boolean; photoFor: EquipmentPhotoLookup; onReload: () => Promise<void>;
}) {
  const board = useRef<HTMLDivElement>(null);
  const [anchors, setAnchors] = useState<{ width: number; points: Map<number, Anchor> }>({ width: 0, points: new Map() });
  const [modelId, setModelId] = useState('');
  const [modelQuery, setModelQuery] = useState('');
  const [fromId, setFromId] = useState<number | null>(null);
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
  const rackLinks = data.links.filter(link => link.kind !== 'split' &&
    (shownPorts.has(link.upstream_port_id) || shownPorts.has(link.downstream_port_id)));
  const drawable = rackLinks.filter(link => shownPorts.has(link.upstream_port_id) && shownPorts.has(link.downstream_port_id));
  const occupied = useMemo(() => new Set(data.links.flatMap(link => [link.upstream_port_id, link.downstream_port_id])), [data.links]);
  const models = data.equipment_templates.filter(t => t.kind === 'patch_cord'
    && (t.ports?.length ?? 0) >= 2 && t.ports.every(p => p.kind === 'optical'));
  const model = models.find(t => String(t.id) === modelId);
  const filteredModels = models.filter(item => item.id === model?.id || matchesModel(item, modelQuery));
  const from = fromId == null ? undefined : portById.get(fromId);
  const to = toId == null ? undefined : portById.get(toId);
  const inspected = inspectedId == null ? undefined : portById.get(inspectedId);
  const inspectedLinks = rackLinks.filter(link => link.upstream_port_id === inspectedId || link.downstream_port_id === inspectedId);
  const source = (port: Port) => opticalOltOutput(port) && assetById.get(port.asset_id)?.kind === 'olt';
  const target = (port: Port) => port.kind === 'optical' && port.direction === 'in'
    && ['dio', 'odf'].includes(assetById.get(port.asset_id)?.kind ?? '');
  const label = (port?: Port) => port ? `${assetById.get(port.asset_id)?.code ?? 'Equipamento'} · ${port.label}` : '—';
  const canSave = Boolean(model && from && to && shownPorts.has(from.id) && shownPorts.has(to.id)
    && source(from) && target(to) && !occupied.has(from.id) && !occupied.has(to.id));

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

  function reset() { setFromId(null); setToId(null); setNotes(''); }

  function selectPort(port: Port) {
    setInspectedId(port.id);
    setFailure('');
    setMessage('');
    if (!model || occupied.has(port.id)) return;
    if (source(port)) { setFromId(port.id); setToId(null); return; }
    if (from && !occupied.has(from.id) && target(port)) { setToId(port.id); return; }
    setFailure(from ? 'Escolha uma entrada óptica livre do DIO/ODF.' : 'Escolha uma saída PON ou óptica livre da OLT.');
  }

  async function save() {
    if (saveLock.current || !canSave || !model || !from || !to) return;
    saveLock.current = true;
    setPending(true);
    setFailure('');
    setMessage('');
    try {
      await requestInventory('/links', { method: 'POST', body: JSON.stringify({
        kind: 'patch', upstream_port_id: from.id, downstream_port_id: to.id,
        cord_template_id: model.id, fiber_id: null, notes: notes.trim(),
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
  const palette = drawable.map((link, i) => ({ link, path: cablePath(link.upstream_port_id, link.downstream_port_id, i) }));
  return <section className="rack-wiring" aria-label="Editor de cabeamento do rack">
    <header className="rack-wire-title">
      <div><h3><Cable size={18} /> Cabeamento do rack</h3>
      <p>Escolha o cordão, clique na saída da OLT e depois na entrada do DIO/ODF.</p></div>
      <span>{drawable.length} {drawable.length === 1 ? 'ligação nesta face' : 'ligações nesta face'}</span>
    </header>
    <div className="rack-wire-tools">
      <label>Buscar modelo<input value={modelQuery} onChange={e => setModelQuery(e.target.value)}
        placeholder="Ex.: SC-APC ou LC-UPC" /></label>
      <label>Modelo do cordão<select value={modelId} disabled={pending} onChange={e => {
        setModelId(e.target.value); reset(); setFailure(''); setMessage('');
      }}>
        <option value="">Selecione no catálogo</option>
        {filteredModels.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
    </div>
    {!models.length && <p className="rack-wire-note">O catálogo ainda não tem cordões ópticos. Verifique se a migração 034 está aplicada.</p>}
    {model && <p className="rack-wire-note" role="status">{!from ? '1. Selecione uma saída da OLT.' :
      !to ? '2. Selecione uma entrada do DIO/ODF.' : '3. Revise as pontas e confirme o registro.'}</p>}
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
                const ready = !used && (source(port) || Boolean(from && target(port)));
                return <button type="button" className="rack-wire-port" key={port.id} disabled={pending}
                  aria-label={`${label(port)} · ${used ? 'vinculada' : 'sem vínculo'}`}
                  aria-pressed={port.id === fromId || port.id === toId || port.id === inspectedId}
                  data-ready={Boolean(model && ready)} data-used={used} onClick={() => selectPort(port)}>
                  <span aria-hidden="true" className="rack-wire-jack" data-rack-jack={port.id} />{port.label}
                </button>;
              })}
              {!portsByDevice.has(asset.id) && <small>Sem portas cadastradas</small>}
            </div>
          </div>
        </li>)}
      </ul>
      <svg className="rack-wire-paths" aria-hidden="true">
        {palette.filter(entry => entry.path).map(({ link, path }) => <path key={link.id} d={path}
          data-wire-link={link.id} data-active={link.upstream_port_id === inspectedId || link.downstream_port_id === inspectedId} />)}
        {preview && <path data-wire-draft="true" d={preview} />}
      </svg>
    </div> : <p className="rack-wire-note">Nenhum equipamento com posição nesta face do rack.</p>}
    {rackLinks.length > drawable.length && <p className="rack-wire-note">Ligações para outra face ou outro equipamento aparecem nos detalhes da porta, sem desenhar um trajeto presumido.</p>}
    {inspected && <div className="rack-wire-info">
      <strong>{label(inspected)}{inspected.connector ? ` · ${inspected.connector}` : ''}</strong>
      {inspectedLinks.length ? <ul>{inspectedLinks.map(link => {
        const peer = portById.get(link.upstream_port_id === inspected.id ? link.downstream_port_id : link.upstream_port_id);
        return <li key={link.id}>{label(peer)} · {link.cord_model_name ?? (link.kind === 'fiber' ? 'Fibra cadastrada' : 'Jumper registrado')}</li>;
      })}</ul> : <p>Sem ligação registrada.</p>}
    </div>}
    {model && from && <div className="rack-wire-confirm">
      <strong>{label(from)} → {label(to)}</strong>
      <p>Confira conectores, polimento e polaridade. O traçado no rack é esquemático.</p>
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
