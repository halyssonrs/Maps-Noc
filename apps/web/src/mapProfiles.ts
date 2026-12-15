import type { NetworkKind } from './data';
import { wholeInventory, type InventoryScope } from './inventoryScope';
import { noFilters, type Filters } from './noc';

export type MapProfile = 'manual' | 'noc' | 'ftth' | 'backbone' | 'engineering';
export type ProfileState = {
  visible: Record<NetworkKind, boolean>;
  clustering: boolean;
  traffic: boolean;
  gis: InventoryScope;
  noc: Filters;
  project: number | null;
};
export const profileOptions: { id: MapProfile; label: string; description: string }[] = [
  { id: 'manual', label: 'Manual', description: 'Camadas e recorte definidos livremente.' },
  { id: 'noc', label: 'NOC', description: 'POPs, backbone, cabos, caixas e CTOs; destaque operacional.' },
  { id: 'ftth', label: 'FTTH', description: 'Rede de acesso: postes, cabos, caixas, splitters, CTOs e ONTs cadastradas.' },
  { id: 'backbone', label: 'Backbone', description: 'POPs, equipamentos e enlaces de backbone; tráfego observado.' },
  { id: 'engineering', label: 'Engenharia', description: 'Infraestrutura completa, sem pontos de clientes.' },
];
const kinds: NetworkKind[] = ['pop', 'equipment', 'splitter', 'ont', 'fiber', 'backbone', 'pole', 'cto', 'splice', 'customer'];
const layers: Record<MapProfile, NetworkKind[]> = {
  manual: kinds.filter(kind => kind !== 'customer'),
  noc: ['pop', 'fiber', 'backbone', 'cto', 'splice'],
  ftth: ['pop', 'splitter', 'ont', 'fiber', 'pole', 'cto', 'splice'],
  backbone: ['pop', 'equipment', 'backbone'],
  engineering: kinds.filter(kind => kind !== 'customer'),
};
export function defaultProfile(id: MapProfile): ProfileState {
  return {
    visible: Object.fromEntries(kinds.map(kind => [kind, layers[id].includes(kind)])) as Record<NetworkKind, boolean>,
    clustering: true, traffic: id === 'backbone', gis: { ...wholeInventory }, noc: { ...noFilters }, project: null,
  };
}
export function profileSnapshot(state: ProfileState): ProfileState {
  return { ...state, visible: { ...state.visible }, gis: { ...state.gis }, noc: { ...state.noc } };
}
