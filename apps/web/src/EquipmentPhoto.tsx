import { useState, type ReactNode } from 'react';
import type { Asset, EquipmentTemplate } from './inventory';

const normalize = (value: string | null) => (value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');

function identity(equipment: Pick<Asset, 'kind' | 'vendor' | 'model'>) {
  const vendor = normalize(equipment.vendor);
  const model = normalize(equipment.model);
  return vendor && model ? JSON.stringify([equipment.kind, vendor, model]) : null;
}

export function createEquipmentPhotoLookup(templates: EquipmentTemplate[]) {
  const byId = new Map(templates.map(template => [template.id, template]));
  const byIdentity = new Map<string, EquipmentTemplate | null>();
  for (const template of templates) {
    const key = identity(template);
    if (key) byIdentity.set(key, byIdentity.has(key) ? null : template);
  }
  return (asset: Asset): EquipmentTemplate | undefined => {
    const key = identity(asset);
    const template = asset.template_id != null ? byId.get(asset.template_id) : key ? byIdentity.get(key) : undefined;
    return template?.has_image && template.kind === asset.kind ? template : undefined;
  };
}

export type EquipmentPhotoLookup = ReturnType<typeof createEquipmentPhotoLookup>;

export function EquipmentPhoto({ template, className, alt = '', children }: {
  template?: EquipmentTemplate; className: string; alt?: string; children?: ReactNode;
}) {
  return template ? <CatalogImage key={template.id} templateId={template.id} className={className} alt={alt}>
    {children}
  </CatalogImage> : children;
}

function CatalogImage({ templateId, className, alt, children }: {
  templateId: number; className: string; alt: string; children?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  return failed ? children : <img className={className} src={`/api/v1/inventory/catalog/equipment/${templateId}/image`}
    alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}
