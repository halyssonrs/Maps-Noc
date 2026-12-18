import { useState, type ReactNode } from 'react';
import type { Asset, EquipmentTemplate } from './inventory';
import { findOltPanel, type OltPanelProfile } from './oltPanelCatalog';
import { oltPanelImage } from './oltPanelImage';
import { calibratedRackImage } from './rackPanelGeometry';
import { fitRackPhoto } from './rackPhotoBounds';
import { findNetworkPanel, networkPanelSource, type NetworkPanelProfile } from './networkPanelCatalog';
import { networkPanelImage } from './networkPanelImage';
import { auxiliaryPanelSource, findAuxiliaryPanel, type AuxiliaryPanelProfile } from './auxiliaryPanelCatalog';
import { auxiliaryPanelImage } from './auxiliaryPanelImage';

const normalize = (value: string | null) => (value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');

function identity(equipment: Pick<Asset, 'kind' | 'vendor' | 'model'>, includeKind = true) {
  const vendor = normalize(equipment.vendor);
  const model = normalize(equipment.model);
  return vendor && model ? JSON.stringify(includeKind ? [equipment.kind, vendor, model] : [vendor, model]) : null;
}

export interface EquipmentVisual {
  id?: number;
  has_image?: boolean;
  panel?: OltPanelProfile;
  networkPanel?: NetworkPanelProfile;
  auxiliaryPanel?: AuxiliaryPanelProfile;
}

// NetBox can describe a known physical device with a generic logical role.
// Only the visual reference is inferred; do not reinterpret its interfaces or kind.
function references(equipment: Pick<Asset, 'kind' | 'vendor' | 'model'>) {
  const generic = equipment.kind === 'equipment';
  const panel = findOltPanel(generic ? { ...equipment, kind: 'olt' } : equipment);
  const networkVisual = (generic || equipment.kind === 'switch' || equipment.kind === 'router')
    ? new Set([findNetworkPanel({ ...equipment, kind: 'switch' }), findNetworkPanel({ ...equipment, kind: 'router' })].filter(Boolean))
    : new Set<NetworkPanelProfile>();
  const networkPanel = networkVisual.size === 1 ? [...networkVisual][0] : undefined;
  // Fail closed if the same identity ever resolves to two distinct device families.
  const auxiliaryPanel = findAuxiliaryPanel(equipment);
  return [panel, networkPanel, auxiliaryPanel].filter(Boolean).length > 1 ? {} : { panel, networkPanel, auxiliaryPanel };
}

function referenceIdentity(visual: ReturnType<typeof references>) {
  if (visual.auxiliaryPanel?.familyOnly) return null;
  const profile = visual.panel ?? visual.networkPanel ?? visual.auxiliaryPanel;
  return profile ? JSON.stringify([visual.panel ? 'olt' : visual.networkPanel ? 'network' : 'auxiliary', normalize(profile.vendor), normalize(profile.model)]) : null;
}

export function catalogEquipmentVisual(template: EquipmentTemplate): EquipmentVisual | undefined {
  const { panel, networkPanel, auxiliaryPanel } = references(template);
  return template.has_image || panel || networkPanel || auxiliaryPanel ? { id: template.id, has_image: template.has_image, panel, networkPanel, auxiliaryPanel } : undefined;
}

export function createEquipmentPhotoLookup(templates: EquipmentTemplate[]) {
  const byId = new Map(templates.map(template => [template.id, template]));
  const byIdentity = new Map<string, EquipmentTemplate | null>();
  const photosByReference = new Map<string, EquipmentTemplate | null>();
  const photosByIdentity = new Map<string, EquipmentTemplate | null>();
  const photosByHardware = new Map<string, EquipmentTemplate | null>();
  for (const template of templates) {
    const key = identity(template);
    if (key) {
      byIdentity.set(key, byIdentity.has(key) ? null : template);
      if (template.has_image) {
        photosByIdentity.set(key, photosByIdentity.has(key) ? null : template);
        const hw = identity(template, false)!;
        photosByHardware.set(hw, photosByHardware.has(hw) ? null : template);
      }
    }
    const reference = referenceIdentity(references(template));
    if (reference && template.has_image) {
      photosByReference.set(reference, photosByReference.has(reference) ? null : template);
    }
  }
  return (asset: Asset): EquipmentVisual | undefined => {
    const key = identity(asset);
    const template = asset.template_id != null ? byId.get(asset.template_id) : key ? byIdentity.get(key) : undefined;
    // An explicitly linked photograph wins. Otherwise reuse the exact physical
    // reference even when NetBox created a separate template for an accepted alias.
    const actual = references(asset);
    const matchesLinked = template?.kind === asset.kind &&
      (!normalize(asset.vendor) || normalize(asset.vendor) === normalize(template.vendor)) &&
      (!normalize(asset.model) || normalize(asset.model) === normalize(template.model));
    const fallback = template && matchesLinked && !key ? references(template) : {};
    const panel = actual.panel ?? fallback.panel;
    const networkPanel = actual.networkPanel ?? fallback.networkPanel;
    const auxiliaryPanel = actual.auxiliaryPanel ?? fallback.auxiliaryPanel;
    if (template?.has_image && template.kind === asset.kind) return { id: template.id, has_image: true, panel, networkPanel, auxiliaryPanel };
    // NetBox can link a unit to its own photo-less template even when the same
    // exact equipment already has a photo in the local catalog. Don't copy bytes
    // or change the link, and don't choose between multiple candidate photos.
    const sharedPhoto = asset.template_id != null && matchesLinked && key
      ? photosByIdentity.get(key) : undefined;
    if (sharedPhoto) return { id: sharedPhoto.id, has_image: true, panel, networkPanel, auxiliaryPanel };
    // A generic NetBox role must not hide an exact photo already in the
    // catalog under a real hardware category. Never change the asset kind.
    const hwKey = identity(asset, false);
    const hwPhoto = hwKey && photosByHardware.get(hwKey);
    if (hwPhoto && ['equipment', 'switch', 'router', 'server', 'olt', 'dio', 'odf'].includes(asset.kind)
      && ['equipment', 'switch', 'router', 'server', 'olt', 'dio', 'odf'].includes(hwPhoto.kind)
      && hwPhoto.kind !== asset.kind && (asset.kind === 'equipment' || hwPhoto.kind === 'equipment')
      && !auxiliaryPanel?.familyOnly && !references(hwPhoto).auxiliaryPanel?.familyOnly) {
      return { id: hwPhoto.id, has_image: true, panel, networkPanel, auxiliaryPanel };
    }
    const reference = referenceIdentity(actual);
    const aliasPhoto = reference && (asset.template_id != null || !key || byIdentity.get(key) !== null)
      ? photosByReference.get(reference) : undefined;
    if (aliasPhoto) return { id: aliasPhoto.id, has_image: true, panel, networkPanel, auxiliaryPanel };
    return panel || networkPanel || auxiliaryPanel ? { id: template?.id, panel, networkPanel, auxiliaryPanel } : undefined;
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
    loading="lazy" decoding="async" draggable={false} /> : template?.networkPanel ?
      <NetworkFrontImage key={template.networkPanel.model} profile={template.networkPanel} className={className} alt={alt} fitRack={fitRack}>
        {children}
      </NetworkFrontImage> : template?.auxiliaryPanel ?
      <AuxFrontImage key={template.auxiliaryPanel.model} profile={template.auxiliaryPanel}
        className={className} alt={alt} fitRack={fitRack} /> : children;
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

function NetworkFrontImage({profile,className,alt,fitRack,children}:{
  profile:NetworkPanelProfile; className:string; alt:string; fitRack:boolean; children?:ReactNode;
}){
  const [failed,setFailed]=useState(false);
  const calibrated=fitRack && calibratedRackImage(profile.file);
  const [ready,setReady]=useState(false);
  const source=profile.file ? import.meta.env.BASE_URL+'equipment-panels/network/'+profile.file : networkPanelImage(profile);
  const origin=profile.file?'community':'illustration';
  return failed||!source ? children : <img className={className} src={source}
    data-network-panel={profile.model} data-panel-origin={origin} data-rack-calibrated={calibrated && ready ? true : undefined}
    alt={alt?alt+' (imagem frontal de referência)':''}
    title={profile.vendor+' '+profile.model+' · referência visual, não é o estado operacional'}
    loading="lazy" decoding="async" draggable={false}
    onLoad={fitRack&&profile.file?e=>{ if (calibrated) setReady(true); else fitRackPhoto(e.currentTarget); }:undefined}
    onError={()=>setFailed(true)} />;
}
export function NetworkPhotoReference({panel}:{panel:NetworkPanelProfile}){
  const upstream=networkPanelSource(panel);
  return <>{upstream&&<><a href={upstream} target="_blank" rel="noopener noreferrer">Imagem NetBox Community (CC0)</a> · </>}
    <a href={panel.reference} target="_blank" rel="noopener noreferrer">Ficha do fabricante</a></>;
}

function AuxFrontImage({profile,className,alt,fitRack}:{profile:AuxiliaryPanelProfile;className:string;alt:string;fitRack:boolean}) {
  const [failed,setFailed]=useState(false);
  const file = failed ? undefined : profile.file;
  return <img className={className} src={file ? import.meta.env.BASE_URL+'equipment-panels/auxiliary/'+file : auxiliaryPanelImage(profile)}
    data-auxiliary-panel={profile.model} data-panel-origin={file ? 'community' : 'illustration'}
    alt={alt ? alt + ' (referência visual)' : ''}
    title={profile.vendor + ' ' + profile.model + (profile.familyOnly ?
      ' · família, revisão exata não informada' : ' · referência visual, a configuração instalada pode variar')}
    loading="lazy" decoding="async" draggable={false}
    onLoad={fitRack && file ? e => fitRackPhoto(e.currentTarget) : undefined}
    onError={file ? () => setFailed(true) : undefined} />;
}

export function AuxiliaryPhotoReference({panel}: {panel: AuxiliaryPanelProfile}) {
  const upstream=auxiliaryPanelSource(panel);
  return <>{panel.familyOnly ? 'Família de equipamento, versão não especificada. ' : ''}
    {upstream && <><a href={upstream} target="_blank" rel="noopener noreferrer">Imagem NetBox Community (CC0)</a> · </>}
    <a href={panel.reference} target="_blank" rel="noopener noreferrer">Imagem e referência técnica</a></>;
}
