import { useState, type ReactNode } from 'react';
import type { Asset, EquipmentTemplate } from './inventory';
import { findOltPanel, type OltPanelProfile } from './oltPanelCatalog';
import { oltPanelImage } from './oltPanelImage';
import { fitRackPhoto } from './rackPhotoBounds';

const normalize = (value: string | null) => (value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');

function identity(equipment: Pick<Asset, 'kind' | 'vendor' | 'model'>) {
  const vendor = normalize(equipment.vendor);
  const model = normalize(equipment.model);
  return vendor && model ? JSON.stringify([equipment.kind, vendor, model]) : null;
}

export interface EquipmentVisual {
  id?: number;
  has_image?: boolean;
  panel?: OltPanelProfile;
}

export function catalogEquipmentVisual(template: EquipmentTemplate): EquipmentVisual | undefined {
  const panel = findOltPanel(template);
  return template.has_image || panel ? { id: template.id, has_image: template.has_image, panel } : undefined;
}

export function createEquipmentPhotoLookup(templates: EquipmentTemplate[]) {
  const byId = new Map(templates.map(template => [template.id, template]));
  const byIdentity = new Map<string, EquipmentTemplate | null>();
  for (const template of templates) {
    const key = identity(template);
    if (key) byIdentity.set(key, byIdentity.has(key) ? null : template);
  }
  return (asset: Asset): EquipmentVisual | undefined => {
    const key = identity(asset);
    const template = asset.template_id != null ? byId.get(asset.template_id) : key ? byIdentity.get(key) : undefined;
    // A linked user's actual photograph always wins. For built-in references, use
    // the recorded model of the physical asset, not a stale or different template.
    const panel = findOltPanel(asset) ?? (template?.kind === asset.kind && !key ? findOltPanel(template) : undefined);
    if (template?.has_image && template.kind === asset.kind) return { id: template.id, has_image: true, panel };
    return panel ? { id: template?.id, panel } : undefined;
  };
}

export type EquipmentPhotoLookup = ReturnType<typeof createEquipmentPhotoLookup>;

export function EquipmentPhoto({ template, className, alt = '', children, fitRack = false }: {
  template?: EquipmentVisual; className: string; alt?: string; children?: ReactNode; fitRack?: boolean;
}) {
  const fallback = template?.panel ? <img className={className} src={oltPanelImage(template.panel)}
    data-olt-panel={template.panel.model} data-panel-origin="illustration"
    alt={alt ? alt + ' (ilustração de referência)' : ''}
    title={template.panel.vendor + ' ' + template.panel.model + ' · ilustração de referência, não é o painel instalado'}
    loading="lazy" decoding="async" draggable={false} /> : children;
  return template?.has_image && template.id != null ? <CatalogImage key={template.id} templateId={template.id} className={className} alt={alt} fitRack={fitRack}>
    {fallback}
  </CatalogImage> : fallback;
}

function CatalogImage({ templateId, className, alt, children, fitRack }: {
  templateId: number; className: string; alt: string; children?: ReactNode; fitRack: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return failed ? children : <img className={className} src={`/api/v1/inventory/catalog/equipment/${templateId}/image`}
    alt={alt} loading="lazy" decoding="async" onLoad={fitRack ? e => fitRackPhoto(e.currentTarget) : undefined} onError={() => setFailed(true)} draggable={false} />;
}

export function OltPhotoReference({ panel }: { panel: OltPanelProfile }) {
  return <>{panel.photoReference && <><a href={panel.photoReference} target="_blank" rel="noopener noreferrer">Abrir foto oficial</a> · </>}
    <a href={panel.reference} target="_blank" rel="noopener noreferrer">Imagens e ficha do fabricante</a></>;
}
