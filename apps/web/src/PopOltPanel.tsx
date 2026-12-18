import { cableEndpoint, hasCopperModule } from './cabling';
import { useMemo, useState } from 'react';
import { Cable, Server } from 'lucide-react';
import { EquipmentPhoto, OltPhotoReference, type EquipmentPhotoLookup } from './EquipmentPhoto';
import { findOltPanel } from './oltPanelCatalog';
import { PortLed, PortLedLegend, portLedState, type PortLeds } from './PortLed';
import type { Asset, Inventory, Port } from './inventory';

export function opticalOltOutput(port: Port) {
  return port.direction === 'out' && (port.kind === 'pon' || port.kind === 'optical') && cableEndpoint(port).medium === 'optical' && port.editor_fiber_id == null;
}

export function PopOltPanel({ data, siteId, photoFor, onPorts, onConnect, onHighlight, canHighlight, leds, onConfigureModule }: {
  data: Inventory; siteId: number; leds: PortLeds; onConfigureModule?: (id: number) => void; photoFor: EquipmentPhotoLookup;
  onPorts: (assetId: number) => void; onConnect: (portId: number) => void;
  onHighlight: (edgeId: string) => void; canHighlight: (edgeId: string) => boolean;
}) {
  const olts = data.assets.filter(asset => asset.site_id === siteId && asset.kind === 'olt');
  const [chosenOlt, setChosenOlt] = useState<number | null>(null);
  const [chosenPort, setChosenPort] = useState<number | null>(null);
  const olt = olts.find(asset => asset.id === chosenOlt) ?? olts[0];
  const ports = data.ports.filter(port => port.asset_id === olt?.id && port.editor_fiber_id == null)
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { numeric: true }));
  const selected = ports.find(port => port.id === chosenPort);
  const assetById = useMemo(() => new Map(data.assets.map(a => [a.id, a])), [data.assets]);
  const portById = useMemo(() => new Map(data.ports.map(p => [p.id, p])), [data.ports]);
  const linksByPort = useMemo(() => {
    const entries = new Map<number, typeof data.links>();
    for (const link of data.links) for (const id of [link.upstream_port_id, link.downstream_port_id]) {
      const links = entries.get(id);
      if (links) links.push(link); else entries.set(id, [link]);
    }
    return entries;
  }, [data.links]);
  const links = selected ? linksByPort.get(selected.id) ?? [] : [];

  if (!olt) return null;
  const panel = findOltPanel(olt);
  const visual = photoFor(olt);
  function portButtons(title: string, items: Port[]) {
    return items.length > 0 && <div className="pop-olt-group" role="group" aria-label={title}>
      <strong>{title}</strong>
      <div>{items.map(port => <button type="button" key={port.id} aria-pressed={selected?.id === port.id}
        onClick={() => { setChosenPort(port.id); onHighlight(''); }}>
        <span className="pop-olt-jack" aria-hidden="true" /><b>{port.label}</b>{portLedState(leds, port) && <PortLed state={portLedState(leds, port)!} label={port.label} portId={port.id} />}
        <small>{linksByPort.has(port.id) ? 'Vinculada' : 'Sem vínculo'}{port.module_profile_label && ` · ${port.module_profile_label}`}</small>
      </button>)}</div>
    </div>;
  }

  return <section className="pop-olt-panel" aria-label="Painel da OLT">
    <div className="pop-olt-header">
      <div><h3>Painel da OLT</h3><p>{olt.code} · {[olt.vendor, olt.model].filter(Boolean).join(' ') || 'Modelo não informado'}</p></div>
      {olts.length > 1 && <label>OLT <select value={olt.id} onChange={event => {
        setChosenOlt(Number(event.target.value)); setChosenPort(null); onHighlight('');
      }}>{olts.map((item: Asset) => <option key={item.id} value={item.id}>{item.code}</option>)}</select></label>}
      <button type="button" onClick={() => onPorts(olt.id)}>Gerenciar portas da OLT</button>
    </div>
    <EquipmentPhoto template={visual} className="pop-olt-photo" alt={`Frente da OLT ${olt.code}`}>
      <p className="pop-olt-face"><Server size={20} aria-hidden="true" /> Painel esquemático · sem foto no catálogo</p>
    </EquipmentPhoto>
    {panel && <p className="pop-olt-hint">{visual?.has_image ? 'Foto cadastrada. ' : 'Painel ilustrativo de referência; placas e portas podem variar. '}
      <OltPhotoReference panel={panel} />.</p>}
    <p className="pop-olt-hint">Selecione uma porta cadastrada para ver as conexões. A posição dos botões não representa a posição física.</p>
    <PortLedLegend mode={leds.mode} />
    {portButtons('Portas PON', ports.filter(p => p.kind === 'pon'))}
    {portButtons('Uplinks e demais interfaces', ports.filter(p => p.kind !== 'pon'))}
    {!ports.length && <p>Esta OLT ainda não tem portas cadastradas. Cadastre ou importe as portas reais para montar o painel.</p>}
    {selected && <div className="pop-olt-detail" aria-live="polite">
      <strong>{selected.label} · {selected.kind === 'pon' ? 'PON' : selected.kind === 'optical' ? 'Óptica' : 'Ethernet'}
        {selected.connector ? ` · ${selected.connector}` : ''}</strong>
      {(selected.kind === 'pon' || selected.kind === 'optical') && <>
        <p>{hasCopperModule(selected) ? 'Módulo RJ45' : 'Módulo óptico'}: {selected.module_profile_label ?? 'Não informado'}{selected.module_part_number && ` · ${selected.module_part_number}`}</p>
        {onConfigureModule && <button type="button" onClick={() => onConfigureModule(selected.id)}>Selecionar módulo óptico</button>}
      </>}
      {!links.length && <p>Sem conexão registrada.</p>}
      {links.map(link => {
        const outgoing = link.upstream_port_id === selected.id;
        const peer = portById.get(outgoing ? link.downstream_port_id : link.upstream_port_id);
        const device = peer && assetById.get(peer.asset_id);
        const fiberEnd = outgoing ? 'out' : 'in';
        const edge = link.kind === 'fiber' ? `edge:${link.id}:${fiberEnd}` : `edge:${link.id}`;
        const fiber = link.fiber_id == null ? undefined : data.fibers.find(f => f.id === link.fiber_id);
        const cable = fiber && data.cables.find(c => c.id === fiber.cable_id);
        const detail = link.cord_model_name || (cable && fiber ? `${cable.code} · fibra ${fiber.strand}` :
          link.kind === 'patch' ? 'Jumper registrado' : 'Ligação registrada');
        return <div className="pop-olt-peer" key={link.id}>
          <span>{device?.code || 'Equipamento não exibido'} · {peer?.label || 'Porta não exibida'}<small>{detail}</small></span>
          {canHighlight(edge) && <button type="button" onClick={() => onHighlight(edge)}>Realçar no esquema</button>}
        </div>;
      })}
      {!links.length && opticalOltOutput(selected) && <button type="button" onClick={() => onConnect(selected.id)}>
        <Cable size={15} aria-hidden="true" /> Conectar ao DIO/ODF
      </button>}
      {!links.length && selected.kind === 'ethernet' && <p>Uma interface cadastrada como Ethernet não é presumida óptica. Para usar um cordão, confirme o meio e o conector na ficha do equipamento.</p>}
    </div>}
  </section>;
}
