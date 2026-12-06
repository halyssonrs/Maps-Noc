import { requestInventory } from './inventory';

export type DeletableEntity =
  | 'sites'
  | 'assets'
  | 'customers'
  | 'cables'
  | 'equipment-templates'
  | 'cable-templates';

export interface DeletionDependency {
  entity: string;
  id: number;
  code: string | null;
  name: string | null;
  relation: string;
  blocking: boolean;
  permanent_blocking: boolean;
  owned: boolean;
}

export interface DeletionDetails {
  entity: DeletableEntity;
  id: number;
  code: string;
  name: string;
  blocking: boolean;
  permanent_blocking: boolean;
  dependencies: DeletionDependency[];
  owned: DeletionDependency[];
}

export interface TrashItem {
  entity: DeletableEntity;
  id: number;
  code: string;
  name: string;
  deleted_at: string;
}

export interface DeletionTarget {
  entity: DeletableEntity;
  id: number;
  code: string;
  name: string;
}

const entityLabels: Record<DeletableEntity, string> = {
  sites: 'POP',
  assets: 'Equipamento',
  customers: 'Cliente',
  cables: 'Cabo óptico',
  'equipment-templates': 'Modelo de equipamento',
  'cable-templates': 'Modelo de cabo',
};

export function entityLabel(entity: DeletableEntity): string {
  return entityLabels[entity];
}

export async function requestDeletionDetails(entity: DeletableEntity, id: number): Promise<DeletionDetails> {
  return requestInventory<DeletionDetails>(`/${entity}/${id}/dependencies`);
}

export async function archiveEntity(entity: DeletableEntity, id: number): Promise<void> {
  await requestInventory<void>(`/${entity}/${id}`, { method: 'DELETE' });
}

export async function restoreEntity(entity: DeletableEntity, id: number): Promise<void> {
  await requestInventory<void>(`/${entity}/${id}/restore`, { method: 'POST' });
}

export async function permanentEntity(entity: DeletableEntity, id: number, code: string): Promise<void> {
  await requestInventory<void>(`/${entity}/${id}/permanent?confirm=${encodeURIComponent(code)}`, {
    method: 'DELETE',
  });
}

export async function requestTrash(): Promise<TrashItem[]> {
  const data = await requestInventory<{ items: TrashItem[] }>('/trash');
  return data.items;
}