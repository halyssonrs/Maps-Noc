import { Cable, Cpu, PanelTop, X, ZoomIn } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ledLabels, PortLed, portLedState, portHasTraffic, type PortLeds } from './PortLed';
import type { Asset, Port } from './inventory';
import { rackFaceLabel, type RackFace, type rackInspection } from './rackInspection';
import './rackPortLens.css';

const kinds = { pon: 'PON', optical: 'Óptica', ethernet: 'Ethernet' };
type Link = ReturnType<ReturnType<typeof rackInspection>['linksFor']>[number];

export function RackPortLens({ asset, face, ports, selected, selectedLink, links, leds, animate,
  onPort, onLink, onPeer, onClose, onConfigureModule }: {
  asset: Asset; face: RackFace; ports: Port[]; selected: Port | undefined; selectedLink: number | null;
  links: Link[]; leds: PortLeds; animate: boolean; onPort: (port: Port) => void; onLink: (id: number) => void;
  onPeer: (port: Port, face: RackFace) => void; onClose: () => void; onConfigureModule?: (id: number) => void;
}) {
  const [large, setLarge] = useState(false);
  const [filter, setFilter] = useState('');
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    // Equipment choice is an explicit navigation action. Announce the opened lens to keyboard users.
    setFilter('');
    section.current?.focus();
  }, [asset.id, face]);
  const module = selected && (selected.module_profile_label || selected.module_profile_code || selected.module_part_number || selected.module_form_factor);
  const led = selected && portLedState(leds, selected);
  const query = filter.trim().toLocaleLowerCase('pt-BR');
  const matched = query ? ports.filter(port =>
    [port.label, port.connector, port.module_profile_label, port.module_part_number].some(text => text?.toLocaleLowerCase('pt-BR').includes(query))) : ports;

  return <section className="rack-port-lens" aria-label={`Lupa de portas de ${asset.code}`} ref={section} tabIndex={-1} data-enlarged={large}>
    <header className="rack-port-lens-head">
      <div><small><PanelTop size={14} aria-hidden="true" /> {rackFaceLabel(face)} · Somente inspeção</small>
        <h3>{asset.code} <span>· {ports.length} {ports.length === 1 ? 'porta' : 'portas'}</span></h3></div>
      <div className="rack-port-lens-actions">
        <button type="button" className="inv-secondary" aria-pressed={large} onClick={() => setLarge(value => !value)}>
          <ZoomIn size={15} aria-hidden="true" /> Ampliar portas
        </button>
        <button type="button" className="plain-button" aria-label="Fechar lupa de portas" onClick={onClose}><X size={18} /></button>
      </div>
    </header>
    <p className="inv-muted">A face indica a montagem do equipamento, não a localização física de cada porta. O desenho é esquemático.</p>
    {ports.length >= 12 && <label className="rack-port-lens-search">Buscar porta ou módulo<input value={filter} maxLength={120}
      onChange={event => setFilter(event.target.value)} placeholder="Ex.: PON 4, LC, QSFP28" /></label>}
    {ports.length > 0 && matched.length === 0 && <p className="inv-muted" role="status">Nenhuma porta corresponde à busca.</p>}
    {!ports.length ? <p className="inv-muted">Nenhuma porta cadastrada.</p> : <div className="rack-port-lens-grid" role="group" aria-label="Selecionar porta">
      {matched.map(port => {
        const state = portLedState(leds, port);
        return <button type="button" key={port.id} aria-pressed={selected?.id === port.id}
          aria-label={`Inspecionar ${port.label}`} onClick={() => onPort(port)}>
          <span aria-hidden="true" className="rack-port-lens-jack" data-kind={port.kind} />
          <strong>{port.label}</strong>{state && <PortLed state={state} label={port.label} portId={port.id} activity={animate && portHasTraffic(leds, port)} />}
          <small>{kinds[port.kind]}{port.connector ? ` · ${port.connector}` : ''}</small>
        </button>;
      })}
    </div>}
    {selected && <div className="rack-port-lens-details" aria-label={`Detalhes de ${selected.label}`}>
      <h4>{selected.label} · {kinds[selected.kind]}</h4>
      {led && <p>Estado Zabbix: {ledLabels[led]}{leds.mode === 'demo' ? ' (simulado)' : ''}.</p>}
      {selected.kind !== 'ethernet' && <div className="rack-port-lens-module">
        <Cpu size={17} aria-hidden="true" />
        <span><strong>Módulo óptico registrado</strong><br />
          {module ? [selected.module_profile_label || selected.module_profile_code, selected.module_form_factor, selected.module_part_number]
            .filter((part, index, values) => Boolean(part) && values.indexOf(part) === index).join(' · ') : 'Não informado'}</span>
        {onConfigureModule && ['olt', 'switch', 'router', 'server', 'equipment'].includes(asset.kind) &&
          <button type="button" className="inv-secondary" onClick={() => onConfigureModule(selected.id)}>Selecionar módulo óptico</button>}
      </div>}
      {links.length ? <ul className="rack-port-lens-links" aria-label="Ligações cadastradas da porta">
        {links.map(link => {
          const label = link.device && link.peer ? `${link.device.code} · ${link.peer.label}` : 'Ponta sem identificação no inventário';
          return <li key={link.id}>
            <button type="button" className="inv-secondary" aria-pressed={selectedLink === link.id} onClick={() => onLink(link.id)}>
              <Cable size={15} aria-hidden="true" /><span><strong>{label}</strong><small>{link.medium} · {link.face ? rackFaceLabel(link.face) : 'Fora da vista deste rack'}</small></span>
            </button>
            {link.face && link.peer && link.device?.id !== asset.id && <button type="button" className="inv-secondary"
              onClick={() => onPeer(link.peer!, link.face!)}>{link.face === face ? 'Inspecionar outra ponta' : `Ver outra ponta na ${rackFaceLabel(link.face).toLocaleLowerCase('pt-BR')}`}</button>}
            {link.face !== face && <small className="inv-muted">Trajeto não desenhado nesta face.</small>}
          </li>;
        })}
      </ul> : <p>Sem ligação registrada.</p>}
    </div>}
  </section>;
}
