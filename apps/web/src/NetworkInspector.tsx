import { ArrowLeft, ArrowRight, Cable, ChevronRight, MapPin, Network, Search, X } from 'lucide-react';
import { useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { targetKey, type NetworkHistory, type NetworkIndex, type NetworkTarget } from './networkInspectorModel';
import './networkInspector.css';

const minWidth = 280;
const maxWidth = 620;
const defaultWidth = 370;
const pageSize = 12;
const clampWidth = (value: number) => Math.max(minWidth, Math.min(maxWidth, value));
const simplify = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

interface Props {
  index: NetworkIndex;
  target: NetworkTarget;
  history: NetworkHistory;
  onVisit: (target: NetworkTarget) => void;
  onHistory: (step: -1 | 1) => void;
  onClose: () => void;
  onLocate?: () => void;
  children?: ReactNode;
}

export function NetworkInspector({ index, target, history, onVisit, onHistory, onClose, onLocate, children }: Props) {
  const [width, setWidth] = useState(defaultWidth);
  const item = index.item(target);
  const key = targetKey(target);
  const previous = history.entries.slice(0, history.index).reverse().find(row => index.item(row));
  const next = history.entries.slice(history.index + 1).find(row => index.item(row));
  const parents = index.parents(target);
  if (!item) return null;

  function resize(event: PointerEvent<HTMLDivElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const panel = event.currentTarget.parentElement?.getBoundingClientRect();
    if (panel) setWidth(clampWidth(Math.round(panel.right - event.clientX)));
  }

  function keyboardResize(event: KeyboardEvent<HTMLDivElement>) {
    const adjustment = event.key === 'ArrowLeft' ? 24 : event.key === 'ArrowRight' ? -24 : 0;
    if (!adjustment && !['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setWidth(value => event.key === 'Home' ? minWidth : event.key === 'End' ? maxWidth : clampWidth(value + adjustment));
  }

  return <section aria-label="Detalhes do elemento" className="network-inspector" style={{ width }}
    onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    }}>
    <div className="network-inspector-grip" role="separator" aria-label="Redimensionar detalhes"
      aria-orientation="vertical" aria-valuenow={width} aria-valuemin={minWidth} aria-valuemax={maxWidth}
      aria-valuetext={`${width} pixels`} tabIndex={0}
      onKeyDown={keyboardResize} onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
      }} onPointerMove={resize} />
    <header className="network-inspector-bar">
      <span><Network aria-hidden="true" size={16} /> Navegação da rede</span>
      <div>
        <button type="button" className="plain-button" aria-label="Voltar na navegação"
          title={previous ? `Voltar: ${index.item(previous)?.label}` : 'Voltar na navegação'}
          disabled={!previous} onClick={() => onHistory(-1)}><ArrowLeft size={16} /></button>
        <button type="button" className="plain-button" aria-label="Avançar na navegação"
          title={next ? `Avançar: ${index.item(next)?.label}` : 'Avançar na navegação'}
          disabled={!next} onClick={() => onHistory(1)}><ArrowRight size={16} /></button>
        <button type="button" className="plain-button" aria-label="Fechar detalhes"
          onClick={onClose}><X size={17} /></button>
      </div>
    </header>
    <div className="network-inspector-scroll" key={key}>
      {parents.length > 0 && <nav className="network-breadcrumbs" aria-label="Local no inventário">
        {parents.map(parent => <span key={targetKey(parent)}>
          <button type="button" title={index.item(parent)?.type}
            onClick={() => onVisit(parent)}>{index.item(parent)?.label}</button>
          <ChevronRight size={13} aria-hidden="true" />
        </span>)}
        <span aria-current="location">{item.label}</span>
      </nav>}
      <div className="network-inspector-title">
        <span className="network-inspector-badge">{item.type}</span>
        <h2>{item.label}</h2><p>{item.detail}</p>
      </div>
      <div className="network-inspector-actions">
        {onLocate && <button className="inv-secondary" type="button" onClick={onLocate}>
          <MapPin size={15} aria-hidden="true" /> Localizar no mapa</button>}
        {children}
      </div>
      <InspectorLinks index={index} target={target} onVisit={onVisit} />
    </div>
  </section>;
}

function InspectorLinks({ index, target, onVisit }: Pick<Props, 'index' | 'target' | 'onVisit'>) {
  const [search, setSearch] = useState('');
  const [limits, setLimits] = useState<Record<string, number>>({});
  const related = useMemo(() => index.related(target), [index, target]);
  const groups = new Map<string, typeof related>();
  const query = simplify(search);
  for (const row of related) {
    const item = index.item(row.target);
    if (!item || (query && !simplify(`${item.label} ${item.type} ${item.detail}`).includes(query))) continue;
    const existing = groups.get(row.group);
    if (existing) existing.push(row);
    else groups.set(row.group, [row]);
  }
  return <div className="network-inspector-links">
    <h3>Vínculos cadastrados</h3>
    {related.length > 0 && <label className="network-inspector-filter">
      <Search size={15} aria-hidden="true" />
      <input aria-label="Filtrar vínculos" value={search} placeholder="Filtrar vínculos…"
        onChange={event => { setSearch(event.target.value); setLimits({}); }} />
    </label>}
    {!groups.size && <p className="network-inspector-empty" role="status">
      {related.length ? 'Nenhum vínculo corresponde à busca.' : 'Nenhum vínculo cadastrado para este elemento.'}</p>}
    {[...groups].map(([group, rows]) => {
      const limit = limits[group] ?? pageSize;
      return <section key={group} aria-label={group} className="network-inspector-group">
        <h4>{group}<span>{rows.length}</span></h4>
        <ul>{rows.slice(0, limit).map(({ target: next }) => {
          const item = index.item(next)!;
          return <li key={targetKey(next)}><button type="button" onClick={() => onVisit(next)}>
            <span className="network-inspector-row-icon">{next.kind === 'cable' ? <Cable size={15} /> : <Network size={15} />}</span>
            <span><strong>{item.label}</strong><small>{item.type} · {item.detail}</small></span>
            <ChevronRight size={15} aria-hidden="true" />
          </button></li>;
        })}</ul>
        {limit < rows.length && <button type="button" className="inv-secondary" onClick={() =>
          setLimits(current => ({ ...current, [group]: limit + pageSize }))}>Mostrar mais em {group}</button>}
      </section>;
    })}
  </div>;
}
