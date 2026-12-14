import { useState } from 'react';
import { FlaskConical, X } from 'lucide-react';
import type { Inventory } from './inventory';
import type { Coordinate } from './data';
import { EngineeringTopology } from './EngineeringTopology';
import { CapacityPlanner } from './CapacityPlanner';
import { OtdrPanel } from './OtdrPanel';
import { FieldRoutes } from './FieldRoutes';
import { BackboneOptics } from './BackboneOptics';
import { BackboneEngineering } from './BackboneEngineering';
import { BidirectionalOptics } from './BidirectionalOptics';

type SimulationPreview = { cableIds: number[]; ctoIds: number[] };

export function EngineeringPanel({ inventory, minimized, onClose, onReload, onLocate, onLocateCable, onLocateAsset, onPreview, onClearMarker }: {
  inventory: Inventory | null; minimized: boolean; onClose: () => void; onReload: () => void;
  onLocate: (point: Coordinate, label?: string) => void; onClearMarker: () => void; onLocateCable: (id: number) => void; onLocateAsset: (id: number) => void;
  onPreview: (value: SimulationPreview | null) => void;
}) {
  const [tab, setTab] = useState<'topology' | 'capacity' | 'otdr' | 'field' | 'backbone' | 'backbone-optics' | 'bidirectional'>('topology');
  return <aside className="inventory-panel" aria-label="Engenharia" style={minimized ? { display: 'none' } : undefined}>
    <div className="inventory-head">
      <div className="inventory-heading-icon"><FlaskConical size={20} /></div>
      <div><h2>Engenharia de rede</h2><p>Planejamento e simulação, sem alterações operacionais</p></div>
      <button type="button" className="plain-button" aria-label="Fechar engenharia" onClick={onClose}><X size={20} /></button>
    </div>
    <div className="inventory-body inv-stack">
      <div className="inv-grid" aria-label="Ferramentas de engenharia">
        {([['topology', 'Simulador e diagrama'], ['capacity', 'Planejamento de ampliação'], ['otdr', 'Importar OTDR'], ['field', 'Rotas de campo'], ['backbone', 'Backbone e contingência'], ['backbone-optics', 'Óptica do backbone'], ['bidirectional', 'Orçamento bidirecional']] as const).map(([key, title]) =>
          <button key={key} className="inv-secondary" type="button" aria-pressed={tab === key} onClick={() => { if (tab !== key) { onPreview(null); onClearMarker(); } setTab(key); }}>{title}</button>)}
      </div>
      {tab === 'backbone' ? <BackboneEngineering /> : tab === 'backbone-optics' ? <BackboneOptics /> : !inventory ? <><p className="inv-error" role="status">Inventário indisponível. Não há topologia para simular.</p><button type="button" className="inv-secondary" onClick={onReload}>Tentar carregar inventário</button></> :
        tab === 'topology' ? <EngineeringTopology data={inventory} onLocateCable={onLocateCable} onLocateAsset={onLocateAsset} onPreview={onPreview} /> :
        tab === 'capacity' ? <CapacityPlanner inventory={inventory} onLocate={onLocate} /> :
        tab === 'otdr' ? <OtdrPanel data={inventory} onLocate={point => onLocate(point, "Evento OTDR estimado (não confirmado)")} onClear={onClearMarker} /> :
        tab === 'bidirectional' ? <BidirectionalOptics data={inventory} /> :
        <FieldRoutes data={inventory} onLocate={point => onLocate(point, "Destino selecionado para equipe de campo")} onClear={onClearMarker} />}
    </div>
  </aside>;
}
