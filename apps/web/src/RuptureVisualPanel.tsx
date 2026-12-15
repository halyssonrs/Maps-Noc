import { useEffect, useId, useRef } from 'react';
import { LocateFixed, Radar, X } from 'lucide-react';
import type { RecordedIncident } from './noc';
import { sampleTime } from './monitoring';
import { eligibleRupture, type RuptureView } from './ruptureVisual';
import './ruptureVisual.css';

const confidence = { none: 'Não determinada', low: 'Baixa', medium: 'Média' };
const count = (value: number | null | undefined) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  ? value.toLocaleString('pt-BR') : '—';

export function RuptureVisualPanel({ incident, view, choices, onSelect, onClose, onFit }: {
  incident: RecordedIncident | null; view: RuptureView | null;
  choices: RecordedIncident[]; onSelect: (incident: RecordedIncident) => void;
  onClose: () => void; onFit: (occupied?: { right?: number; bottom?: number }) => void;
}) {
  const titleId = useId();
  const root = useRef<HTMLElement>(null);
  const eligible = choices.filter(eligibleRupture);
  const impact = incident?.impact;
  const mapped = view?.candidates.filter(row => row.mapped).length ?? 0;
  const active = incident && view?.eligible;
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  return <section className="rupture-visual-panel" tabIndex={-1} ref={root} aria-labelledby={titleId}>
    <header>
      <span className="rupture-visual-icon" aria-hidden="true"><Radar size={18} /></span>
      <div><small>TRIAGEM NO MAPA</small><h2 id={titleId}>Modo visual de rompimento</h2></div>
      <button type="button" className="plain-button rupture-visual-close" aria-label="Fechar modo de rompimento" onClick={onClose}><X size={19} /></button>
    </header>
    {eligible.length > 0 && <label className="rupture-visual-choice">
      Incidente
      <select aria-label="Incidente" value={eligible.some(row => row.id === incident?.id) ? incident?.id : ''} onChange={event => {
        const choice = eligible.find(row => String(row.id) === event.target.value);
        if (choice) onSelect(choice);
      }}>
        <option value="" disabled>Selecione um incidente</option>
        {eligible.map(row => <option key={row.id} value={row.id}>#{row.id} · {row.olt} / {row.pon}</option>)}
      </select>
    </label>}
    {!incident && <p className="rupture-visual-muted">{eligible.length ? 'Escolha um incidente real em aberto para destacar o impacto.' :
      'Nenhum incidente real em aberto disponível neste recorte. Não indica ausência de falhas.'}</p>}
    {incident && !active && <p className="rupture-visual-state" role="status">{incident.resolved_at !== null ?
      `Recuperação registrada para o incidente #${incident.id}. O destaque de rompimento foi retirado.` :
      'Este registro não oferece evidência de um incidente real em aberto.'}</p>}
    {active && <div className="rupture-visual-details">
      <p className="rupture-visual-state" role="status">
        {view.current ? 'Incidente em aberto · evidência atual' : 'Última evidência registrada · sem confirmação atual'}
      </p>
      <h3>#{incident.id} · {incident.olt} / {incident.pon}</h3>
      <p>{[incident.site_code, incident.area || incident.city].filter(Boolean).join(' · ') || 'Área de referência não registrada'}</p>
      <p className="rupture-visual-muted">Abertura: {sampleTime(incident.opened_at)} · Confiança da localização: {confidence[incident.confidence] ?? confidence.none}</p>
      <dl className="rupture-visual-counts">
        <div><dt>Clientes vinculados</dt><dd>{count(impact?.total)}</dd></div>
        <div><dt>Offline observados</dt><dd>{count(impact?.radius_available ? impact.offline : null)}</dd></div>
        <div><dt>Sem evidência</dt><dd>{count(impact?.radius_available ? impact.unknown : null)}</dd></div>
      </dl>
      <small className="rupture-visual-muted">{impact?.radius_available ? 'Contagens agregadas da última avaliação do incidente.' :
        impact ? 'RADIUS indisponível na avaliação. Quantidades offline e sem evidência não confirmadas.' :
        `Sem contagem confirmada de clientes. ONUs registradas no incidente: ${count(incident.affected_onus)}.`}</small>
      <ul className="rupture-visual-key" data-evidence={view.current ? 'current' : 'recorded'} aria-label="Legenda dos destaques">
        {view.affected > 0 && <li><i data-kind="affected" />{view.affected} CTO(s) com impacto registrado</li>}
        {view.possible > 0 && <li><i data-kind="possible" />{view.possible} CTO(s) possivelmente afetada(s)</li>}
        {mapped > 0 && <li><i data-kind="candidate" />{mapped} trecho(s) candidato(s) no mapa</li>}
      </ul>
      {view.affected + view.possible > view.mappedCtos && <small className="rupture-visual-muted">Parte das CTOs não tem geometria válida neste recorte.</small>}
      {view.candidates.length > 0 ? <details>
        <summary>{view.candidates.length} trecho(s) candidato(s)</summary>
        <ul>{view.candidates.map(row => <li key={row.id}>
          {row.code || `Cabo #${row.id}`} · {row.scope === 'fiber' ? 'hipótese de fibra, não do cabo inteiro' : 'hipótese de cabo'}
          {row.corroborated === false ? ' · não corroborado pela avaliação atual' : !row.mapped && ' · sem traçado neste recorte'}
        </li>)}</ul>
      </details> : <small className="rupture-visual-muted">Nenhum trecho com evidência suficiente registrado. Alarme de PON não confirma rompimento.</small>}
      {mapped > 0 && <small className="rupture-visual-muted">A faixa realça o traçado cadastrado. Não indica raio de busca, extensão afetada ou ponto de corte medido.</small>}
      <button type="button" className="inv-secondary rupture-visual-fit" onClick={() => {
        const bounds = root.current?.getBoundingClientRect();
        if (!bounds) { onFit(); return; }
        onFit(window.matchMedia('(max-width: 700px)').matches
          ? { bottom: bounds.height + 31 } : { right: bounds.width + 14 });
      }} disabled={!view.collection.features.length}>
        <LocateFixed size={16} aria-hidden="true" /> Enquadrar evidências
      </button>
    </div>}
  </section>;
}
