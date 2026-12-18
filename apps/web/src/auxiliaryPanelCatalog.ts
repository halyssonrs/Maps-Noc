// Visual references only. No profile creates ports, changes a device role,
// dimensions, or rack placement. Model-family-only descriptions are illustrations.
import { extendedEquipmentPanels } from './extendedEquipmentPanels';
import { normalizeEquipmentName } from './equipmentModelIdentity';

export type AuxiliaryFace = 'converter' | 'battery' | 'camera' | 'dio' | 'equalizer' | 'rectifier' | 'organizer' | 'poe' | 'drawer' | 'wifi' | 'server' | 'modular' | 'distribution' | 'opticalShelf' | 'dvr' | 'ups' | 'patchPanel' | 'powerShelf';
export interface AuxiliaryPanelProfile {
  vendor: string;
  model: string;
  kinds: string[];
  reference: string;
  face: AuxiliaryFace;
  aliases?: string[];
  familyOnly?: boolean;
  rating?: string;
  /** Visual proportions only, never a source of mounted height or ports. */
  heightHint?: number;
  panelColor?: string;
  caption?: string;
  sectionCount?: number;
  file?: string;
  communityPath?: string;
}

const converter = 'https://algcom.com.br/produtos/conversor-dcdc-isolado-48v';
export const auxiliaryPanelCatalog: AuxiliaryPanelProfile[] = [
  ...extendedEquipmentPanels,
  { vendor: 'ALGcom', model: 'FC-48-12-10-ST', kinds: ['equipment'], face: 'converter', rating: '12 V / 10 A', reference: converter,
    aliases: ['FC-4812-10-ST', 'FC 48 12 10 ST', 'Conversor DC/DC Isolado ±48V para 12V/10A ALGcom FC 48 12 10 ST'] },
  { vendor: 'ALGcom', model: 'FC-48-24-05-ST', kinds: ['equipment'], face: 'converter', rating: '24 V / 5 A', reference: converter,
    aliases: ['FC-4824-05-ST', 'FC 48 24 05 ST', 'Conversor DC/DC Isolado ±48V para 24V/05A ALGcom FC 48 24 05 ST'] },
  { vendor: 'Moura', model: '12MN105', kinds: ['equipment'], face: 'battery', rating: '12 V / 105 Ah',
    reference: 'https://5df841b7b6204c6b.cdn.gocache.net/marketing/asset/378/126327-a-502a7296.pdf',
    aliases: ['Bateria Estacionária Moura Nobreak 12MN105 12v 105AH'] },
  { vendor: 'Intelbras', model: 'iM5 SC', kinds: ['equipment'], face: 'camera',
    reference: 'https://loja.intelbras.com.br/camera-wi-fi-im5s-c/p',
    aliases: ['Câmera Inteligente Wi-Fi iM5 SC Full HD Branca Intelbras'] },
  { vendor: 'Fibracem', model: 'DIO 36 FO', kinds: ['odf', 'dio', 'equipment'], face: 'dio', familyOnly: true,
    reference: 'https://www.fibracem.com/produtos/dio-fit-plus-f2x-36-fibras',
    aliases: ['DIO 36FO', 'DIO 36 fibras'] },
  { vendor: 'JFA', model: 'Equalizador de baterias', kinds: ['equipment'], face: 'equalizer',
    reference: 'https://energia.jfaeletronicos.com/wp-content/uploads/sites/3/2023/06/Final_Inversor-Senoidal-3000W-Manual-RV01-3.pdf#page=3',
    aliases: ['Equalizador E Balanceador De Baterias Solar Off Grid Jfa'] },
  { vendor: 'Huawei', model: 'ETP4890-A2 90A', kinds: ['equipment'], face: 'rectifier', rating: '48 V / 90 A',
    reference: 'https://www.cdiweb.com/datasheets/huawei/etp4890-a2%20power%20system%20datasheet.pdf',
    aliases: ['FONTE RETIFICADORA NOBREAK 48V 90A C/ 3* MÓDULOS 30A (ETP4890-A2 90A)', 'FONTE RETIFICADORA NOBREAK 48V 90A C/ 3* MÃDULOS 30A (ETP4890-A2 90A)'] },
  { vendor: 'Rosenberger', model: 'Organizador de cabo', kinds: ['equipment'], face: 'organizer', familyOnly: true,
    reference: 'https://osi.rosenberger.com/product/cable-management-system/' },
  { vendor: 'JFA', model: 'Patch Panel PoE Gigabit Gerenciável 10 Portas', kinds: ['equipment', 'odf', 'dio'], face: 'poe',
    reference: 'https://energia.jfaeletronicos.com/wp-content/uploads/sites/3/2021/07/manual-jfa-patch-panel-POE-10P-gerenciavel-RV03-1.pdf',
    aliases: ['Patch Panel Poe Gigabit Gerenciavel 10 Portas Jfa'] },
  { vendor: 'Fibracem', model: 'Gaveta para acomodação de cordões', kinds: ['equipment'], face: 'drawer', familyOnly: true,
    reference: 'https://www.fibracem.com/produtos/gaveta-para-acomoda%C3%A7%C3%A3o-de-cord%C3%B5es',
    aliases: ['Gaveta Reserva Técnica/acomodação De Cordão Fibracem', 'Gaveta Reserva Técnica/acomodaçao De Cordão Fibracem'] },
  { vendor: 'TP-Link', model: 'TL-WR820N', kinds: ['router', 'equipment'], face: 'wifi',
    reference: 'https://www.tp-link.com/br/home-networking/wifi-router/tl-wr820n/',
    aliases: ['Roteador Wireless Tp-Link Tl-Wr820N 300Mbps'] },
];

const maker = (value?: string | null) => {
  const key = normalizeEquipmentName(value);
  if (key === "tp'link") return 'tp-link';
  return key === 'zte/ multilaser' ? 'zte/multilaser' : key;
};
const index = new Map<string, AuxiliaryPanelProfile | null>();
for (const profile of auxiliaryPanelCatalog) {
  for (const name of [profile.model, ...(profile.aliases ?? [])]) {
    // Windows consoles sometimes decode UTF-8 as Windows-1252. Index the
    // specific, reversible spelling of each known alias, not fuzzy matches.
    const encoded = new TextDecoder('windows-1252').decode(new TextEncoder().encode(name));
    for (const spelling of new Set([name, encoded])) {
      const key = maker(profile.vendor) + '\0' + normalizeEquipmentName(spelling);
      const current = index.get(key);
      index.set(key, current !== undefined && current !== profile ? null : profile);
    }
  }
}

export function findAuxiliaryPanel(equipment: {kind: string; vendor?: string | null; model?: string | null}) {
  const vendor = maker(equipment.vendor);
  const name = normalizeEquipmentName(equipment.model);
  if (!vendor || !name) return undefined;
  const makerPrefix = normalizeEquipmentName(equipment.vendor) + ' ';
  const direct = index.get(vendor + '\0' + name);
  // Only remove the explicit leading manufacturer; technical suffixes still
  // need a catalog alias. An ambiguous entry must not fall through.
  const profile = direct !== undefined || !name.startsWith(makerPrefix)
    ? direct : index.get(vendor + '\0' + name.slice(makerPrefix.length));
  return profile?.kinds.includes(equipment.kind) ? profile : undefined;
}

export function auxiliaryPanelSource(profile: AuxiliaryPanelProfile) {
  return profile.communityPath ? 'https://github.com/netbox-community/devicetype-library/blob/37ca340eaf5e14df408e64ed6e60e5a43db89e68/' + profile.communityPath : undefined;
}
