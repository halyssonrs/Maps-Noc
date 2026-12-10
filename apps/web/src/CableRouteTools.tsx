import { Check, Minus, Move, Plus, Undo2 } from 'lucide-react';
import { formatDistance, routeLength } from './geography';
import type { MapPick } from './InventoryForm';

type LinePick = Extract<MapPick, { kind: 'line' }>;

export function CableRouteTools({ picker, onChange, onApply, onCancel }: {
  picker: LinePick; onChange: (next: LinePick) => void; onApply: () => void; onCancel: () => void;
}) {
  const vertex = picker.selected;
  const insert = picker.action === 'insert', move = picker.action === 'move';
  return <section className="draft-view cable-draft" aria-label="Traçado do cabo">
    <div className="draft-head"><div><h2>{picker.editing ? 'Editar traçado do cabo' : 'Traçado do cabo'}</h2>
      <p>{picker.points.length} {picker.points.length === 1 ? 'vértice' : 'vértices'} · {
        !picker.editing ? 'clique no mapa' : insert ? 'clique perto de um trecho' : move ? 'clique na nova posição' : 'selecione ou arraste um vértice'
      }</p></div>
      <output aria-label="Comprimento do cabo">{formatDistance(routeLength(picker.points))}</output></div>
    {picker.editing && <div className="cable-route-actions">
      <label>Vértice <select aria-label="Vértice do traçado" value={vertex ?? ''} onChange={event => {
        onChange({ ...picker, selected: event.target.value === '' ? undefined : Number(event.target.value), action: 'select' });
      }}>
        <option value="">Selecione</option>{picker.points.map((_, index) => <option key={index} value={index}>{index + 1}</option>)}
      </select></label>
      <button type="button" aria-pressed={insert} disabled={picker.points.length >= 5000}
        onClick={() => onChange({ ...picker, action: insert ? 'select' : 'insert' })}><Plus size={15} /> Inserir vértice</button>
      <button type="button" aria-pressed={move} disabled={vertex === undefined}
        onClick={() => onChange({ ...picker, action: move ? 'select' : 'move' })}><Move size={15} /> Mover vértice</button>
      <button type="button" disabled={vertex === undefined || picker.points.length <= 2} onClick={() => {
        onChange({ ...picker, selected: undefined, action: 'select', points: picker.points.filter((_, index) => index !== vertex),
          previous: [...(picker.previous ?? []).slice(-24), picker.points] });
      }}><Minus size={15} /> Remover vértice</button>
    </div>}
    <div className="draft-actions">
      <button type="button" onClick={onCancel}>Cancelar</button>
      <button type="button" aria-label="Desfazer vértice" title="Desfazer vértice"
        disabled={picker.editing ? !picker.previous?.length : !picker.points.length} onClick={() => {
          if (picker.editing) {
            onChange({ ...picker, points: picker.previous!.at(-1)!, previous: picker.previous!.slice(0, -1), action: 'select', selected: undefined });
          } else onChange({ ...picker, points: picker.points.slice(0, -1) });
        }}><Undo2 size={16} /></button>
      <button type="button" className="accent-button" disabled={picker.points.length < 2} onClick={onApply}><Check size={16} /> Aplicar traçado</button>
    </div>
  </section>;
}
