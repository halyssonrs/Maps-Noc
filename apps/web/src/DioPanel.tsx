import { useMemo, useState } from 'react';
import { dioPosition, externalLinks, isOpticalDio, suggestedDioCapacity } from './dioTopology';
import { requestInventory, portLabel, type Asset, type Inventory, type Port } from './inventory';
import './dioPanel.css';

export function DioPanel({ data, siteId, assetId, onReload, onFusions, onTraceFiber, canEdit = true }: {
  data: Inventory; siteId: number; assetId?: number; onReload: () => Promise<void>;
  onFusions?: (id: number) => void; onTraceFiber?: (cableId: number, fiberId: number) => void; canEdit?: boolean;
}) {
  const ports = useMemo(() => {
    const byAsset = new Map<number, Port[]>();
    for (const port of data.ports) {
      const group = byAsset.get(port.asset_id) ?? [];
      group.push(port);
      byAsset.set(port.asset_id, group);
    }
    return byAsset;
  }, [data.ports]);
  const devices = data.assets.filter(a => a.site_id === siteId &&
    (assetId == null || a.id === assetId) && isOpticalDio(a, ports.get(a.id) ?? []));
  const [chosen, setChosen] = useState<number | null>(null);
  const dio = devices.find(a => a.id === chosen) ?? devices[0];
  if (!dio) return null;
  return <DioDevice key={dio.id} data={data} dio={dio} devices={devices} onDevice={setChosen} onReload={onReload} onFusions={onFusions} onTraceFiber={onTraceFiber} canEdit={canEdit} />;
}

function DioDevice({ data, dio, devices, onDevice, onReload, onFusions, onTraceFiber, canEdit }: {
  data: Inventory; dio: Asset; devices: Asset[]; onDevice: (id: number) => void;
  onReload: () => Promise<void>; onFusions?: (id: number) => void; onTraceFiber?: (cableId: number, fiberId: number) => void; canEdit: boolean;
}) {
  const model = data.equipment_templates.find(t => t.id === dio.template_id);
  const ports = data.ports.filter(p => p.asset_id === dio.id && p.editor_fiber_id == null);
  const pairs = new Map<number, {in?: Port; out?: Port}>();
  for (const port of ports) {
    const number = dioPosition(port);
    if (number == null || !port.direction) continue;
    const pair = pairs.get(number) ?? {};
    if (!pair[port.direction]) pair[port.direction] = port;
    pairs.set(number,pair);
  }
  const maxPosition = Math.max(0,...pairs.keys());
  const registeredCapacity = model?.capacity ?? dio.capacity;
  const suggested = registeredCapacity == null ? suggestedDioCapacity(dio.model || model?.model) : undefined;
  const [capacity, setCapacity] = useState(String(registeredCapacity ?? suggested ?? ''));
  const [cableId, setCableId] = useState('');
  const [first, setFirst] = useState('1');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const outside = useMemo(() => externalLinks(data), [data]);
  const portIds = new Set(ports.map(p => p.id));
  const front = new Map(outside.filter(e => portIds.has(e.downstream_port_id)).map(e => [e.downstream_port_id,e]));
  const rear = new Map(outside.filter(e => portIds.has(e.upstream_port_id)).map(e => [e.upstream_port_id,e]));
  const fiberById = new Map(data.fibers.map(f => [f.id,f]));
  const cableCounts = new Map<number,number>();
  for (const fiber of data.fibers) cableCounts.set(fiber.cable_id,(cableCounts.get(fiber.cable_id) ?? 0)+1);
  const candidates = data.cables.flatMap(cable => {
    const local = (side: 'origin'|'destination') => cable[`${side}_asset_id`] === dio.id ||
      (cable[`${side}_asset_id`] == null && dio.site_id != null && cable[`${side}_site_id`] === dio.site_id);
    const a = local('origin'), z = local('destination');
    if (a === z) return [];
    const box = data.assets.find(v => v.id === (a ? cable.destination_asset_id : cable.origin_asset_id) && ['cto','splice'].includes(v.kind));
    return box ? [{cable, box, reverse: z, count: cableCounts.get(cable.id) ?? 0}] : [];
  });
  const chosenCable = candidates.find(c => String(c.cable.id) === cableId);
  const count = Number(capacity);
  const rows = Array.from({ length: Math.min(144, Math.max(maxPosition, Number(dio.capacity ?? 0))) }, (_,i) => i+1);
  const through = new Set(data.links.filter(e => e.kind === 'patch').map(e => `${e.upstream_port_id}:${e.downstream_port_id}`));
  const prepared = Boolean(dio.capacity && rows.length === dio.capacity && rows.every(n => {
    const pair = pairs.get(n); return pair?.in && pair?.out && through.has(`${pair.in.id}:${pair.out.id}`);
  }));
  function describe(port: Port | undefined, side: 'in'|'out') {
    if (!port) return 'Não cadastrada';
    const link = (side === 'in' ? front : rear).get(port.id);
    const rx = outside.find(edge => edge.secondary_dio_port_id === port.id);
    if (rx) {
      const a = data.ports.find(p => p.id === rx.upstream_port_id);
      const z = data.ports.find(p => p.id === rx.downstream_port_id);
      const peer = a?.asset_id === dio.id ? z : a;
      return peer ? `RX · ${portLabel(peer,data)}` : 'RX reservado';
    }
    if (!link) return 'Livre';
    const fiber = link.fiber_id == null ? undefined : fiberById.get(link.fiber_id);
    const cable = fiber && data.cables.find(c => c.id === fiber.cable_id);
    const peer = data.ports.find(p=>p.id === (side === 'in' ? link.upstream_port_id : link.downstream_port_id));
    return fiber && cable ? `${cable.code} · FO ${fiber.strand}` : peer ? portLabel(peer,data) : 'Ligada';
  }
  async function submit(action: 'prepare'|'terminate') {
    if (busy || !canEdit) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await requestInventory(`/dio/${dio.id}/${action}`, { method:'POST', body: JSON.stringify(action === 'prepare' ?
        {capacity:count} : {cable_id:Number(cableId),first_position:Number(first),reverse:chosenCable?.reverse ?? false}) });
      await onReload();
      setNotice(action === 'prepare' ? 'Posições preparadas; ligações existentes preservadas.' : 'Fibras terminadas no DIO e na caixa escolhida.');
      setConfirmed(false);
    } catch(e) { setError(e instanceof Error ? e.message : 'Não foi possível salvar.'); }
    finally { setBusy(false); }
  }
  return <section className="pop-dio-panel" aria-label="Painel do DIO">
    <header><div><h3>Painel do DIO</h3><p>{dio.code} · {dio.model ?? 'Distribuidor óptico'}</p></div>
      {devices.length > 1 && <label>DIO<select value={dio.id} onChange={e=>onDevice(Number(e.target.value))}>{devices.map(a=><option key={a.id} value={a.id}>{a.code}</option>)}</select></label>}</header>
    <p>Frente (cordão da OLT/switch) → continuidade da posição → traseira (pigtail e fibra do cabo externo).</p>
    <div className="dio-actions"><label>Capacidade física (FO)<input type="number" min="1" max="144" step="1" value={capacity} onChange={e=>setCapacity(e.target.value)} disabled={!canEdit || busy || Boolean(model?.capacity)} /></label>
      <button type="button" className="inv-primary" disabled={!canEdit || busy || !Number.isInteger(count) || count < Math.max(maxPosition,1) || count>144} onClick={()=>void submit('prepare')}>Preparar posições frente/traseira</button></div>
    {suggested != null && <p>O modelo indica {suggested} FO. Confira a capacidade instalada antes de preparar as posições.</p>}
    {registeredCapacity == null && suggested == null && <p>Informe a capacidade física do DIO. Não use a altura do rack nem a quantidade de portas importadas.</p>}
    <p>Os pares reaproveitam portas numeradas existentes. Confira se as posições correspondem ao DIO instalado.</p>
    {rows.length > 0 && <div className="dio-position-list" role="group" aria-label="Posições do DIO">
      {rows.map(n=>{const pair=pairs.get(n);const linked=Boolean(pair?.in&&pair?.out&&through.has(`${pair.in.id}:${pair.out.id}`));const rearFiberId = pair?.out && rear.get(pair.out.id)?.fiber_id;
        const fiber = rearFiberId == null ? undefined : fiberById.get(rearFiberId);
        return <div className="dio-position" key={n}>
        <b>{String(n).padStart(2,'0')}</b><span><strong>Frente · {pair?.in?.label ?? '—'}</strong><small>{describe(pair?.in,'in')}</small></span>
        <span data-linked={linked} className="dio-continuity">{linked ? '↔ Contínua' : '○ Sem vínculo'}</span>
        <span><strong>Traseira · {pair?.out?.label ?? '—'}</strong><small>{describe(pair?.out,'out')}</small>
          {fiber && onTraceFiber && <button type="button" className="inv-secondary"
            onClick={()=>onTraceFiber(fiber.cable_id, fiber.id)}>Rastrear fibra da posição {n}</button>}</span>
      </div>;})}
    </div>}
    {onFusions && <div className="dio-actions">
      <button type="button" className="inv-secondary" disabled={busy} onClick={() => onFusions(dio.id)}>Fusões entre cabos</button>
      <small>Abra os tubos e emende duas fibras na bandeja. Isso não altera cordões nem tomadas do DIO.</small>
    </div>}
    <h4>Terminar cabo até a caixa na rua</h4>
    <p>Selecione um cabo cujo traçado já esteja cadastrado e ligado à caixa. A numeração será usada sem criar geometria fictícia.</p>
    {!candidates.length && <p role="status">Nenhum cabo com ponta neste POP/DIO e outra ponta numa CTO/CEO. Vincule as pontas do cabo no mapa antes.</p>}
    <div className="dio-actions"><label>Cabo para a caixa<select value={cableId} disabled={busy} onChange={e=>{setCableId(e.target.value);setConfirmed(false);}}>
      <option value="">Selecione um cabo</option>{candidates.map(c=><option key={c.cable.id} value={c.cable.id}>{c.cable.code} → {c.box.code} · {c.count} FO</option>)}</select></label>
      <label>Primeira posição no DIO<input type="number" min="1" max={dio.capacity ?? 144} value={first} onChange={e=>{setFirst(e.target.value);setConfirmed(false);}} disabled={busy} /></label></div>
    {chosenCable && <><p>{chosenCable.count} fibras → posições {first} a {Number(first)+chosenCable.count-1}, destino {chosenCable.box.code}. {chosenCable.reverse && 'O sentido do traçado será invertido, preservando seu percurso.'}</p>
      {!chosenCable.count && <p>Cadastre as fibras reais em Abrir cabo antes de terminar.</p>}
      <label className="dio-confirm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)} /> Confirmo que as fibras correspondem a estas posições na instalação.</label></>}
    <button type="button" className="inv-primary" disabled={!canEdit || !prepared || busy || !chosenCable?.count || !confirmed ||
      !Number.isInteger(Number(first)) || Number(first)<1 || Number(first)+chosenCable.count-1>(dio.capacity ?? 0)}
      onClick={()=>void submit('terminate')}>Registrar terminações do cabo</button>
    {error && <p role="alert" className="pop-error">{error}</p>}{notice && <p role="status" className="pop-success">{notice}</p>}
  </section>;
}
