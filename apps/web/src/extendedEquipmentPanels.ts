import type { AuxiliaryPanelProfile } from './auxiliaryPanelCatalog';

type Visual = Pick<AuxiliaryPanelProfile, 'face' | 'rating' | 'heightHint' | 'panelColor' | 'caption' | 'familyOnly' | 'sectionCount'>;
const known = (vendor: string, model: string, kinds: string[], reference: string, visual: Visual, aliases: string[] = []): AuxiliaryPanelProfile =>
  ({vendor, model, kinds, reference, aliases, ...visual});
const dc = ['equipment'], routers = ['router','equipment'], panels = ['dio','odf','equipment'];
const dellDocs = (sku: string) => `https://www.dell.com/support/product-details/en-us/product/poweredge-${sku}/resources/manuals`;
const dell = (sku: string, units: number, variant: string, aliases: string[] = [], file?: string): AuxiliaryPanelProfile => ({
  ...known('Dell', `PowerEdge ${sku}`, ['server','equipment'], dellDocs(sku.toLowerCase()), {
    face:'server',heightHint:units,caption:variant,
  },aliases), file,
  communityPath: file && `elevation-images/Dell/dell-poweredge-${sku.toLowerCase()}.front.${sku === 'R440' ? 'png' : 'jpg'}`,
});
const fibracem = 'https://www.fibracem.com/produtos/dio-fit';
const padtec = 'https://www.padtec.com.br/plataforma/lightpad-i6400g/';
const deltaRT = 'https://www.deltapowersolutions.com/pt-br/mcis/5kva-10kva-monofasico-ups-serie-rt-especificacoes-tecnicas.php';

export const extendedEquipmentPanels: AuxiliaryPanelProfile[] = [
  dell('R440',1,'Frontais variam por baias', ['Servidor Dell PowerEdge R440 - Intel Xeon 4110 Silver Octacore, 1024GB DDR4, 8 Baias de 2,5 - 2 SSDs'],'dell-poweredge-r440.webp'),
  dell('R540',2,'Frontais variam por baias',[],'dell-poweredge-r540.webp'),
  dell('R740',2,'Chassi 2U', ['Dell Poweredge R740 Servidor 2,1 Ghz 16 GB Rack (2u) Intel Xeon 750 W DDR4-SDRAM']),
  dell('R660xs',1,'Chassi 1U'),
  dell('R240',1,'Chassi 1U'),
  known('Huawei','NetEngine 8000 M4 DC',routers,
    'https://info.support.huawei.com/info-finder/vue/en/enterprise/openSearch?keyword=CR8PM4BASDC2+supported+Service+Card',
    {face:'modular',heightHint:2,sectionCount:4,caption:'CHASSI DC'}, ['Roteador Huawei Ne8000 M4 Dc','NE8000 M4 DC','NetEngine 8000 M4 (DC)']),
  known('Huawei','NetEngine 8000 M8 DC',routers,
    'https://info.support.huawei.com/info-finder/vue/en/enterprise/openSearch?keyword=NetEngine+8000+M8+Image',
    {face:'modular',heightHint:3,sectionCount:8,caption:'CHASSI DC'}, ['NE8000 M8 DC','NetEngine 8000 M8 (DC)']),
  known('Huawei','NE20E-S2F',routers,
    'https://info.support.huawei.com/info-finder/search-center/en/enterprise/security/-pid-21156718/hardwarecenter',
    {face:'modular',heightHint:2,caption:'CHASSI NE20E',sectionCount:2}, ['NE20E-S2F CC','NetEngine NE20E-S2F']),
  known('Huawei','DPD63-8-8',dc,
    'https://fccid.io/m/b698f6edc29cfca9dc705004e446dce263e469fbde8ff903f50ba946ee512cb5.pdf#page=99',
    {face:'distribution',caption:'DISTRIBUIÇÃO CC'}, ['DPD63-8-8 DC PDB']),
  known('Huawei','OptiXtrans E9605',dc,
    'https://e.huawei.com/marketingcloud/pep/asset/20000001/Material/0f9e00e3f2ca431693884a01667d7ec6/M3T1A669N1188254857740624027/OptiXtrans%20E9600%20Family%20-.pdf#page=2',
    {face:'modular',heightHint:4,sectionCount:5,caption:'DWDM · CHASSI MODULAR'}, ['OptiXtrans E9600 DWDM Huawei Telecom Equipment OptiXtrans E9605']),
  known('Huawei','Fonte retificadora redundante',dc,
    'https://digitalpower.huawei.com/en/site-power-facility/',
    {face:'powerShelf',heightHint:2,familyOnly:true,caption:'RETIFICAÇÃO CC'}, ['Fonte Retificadora Redundante Huawei']),
  known('PADTEC','LightPad i6400G',dc,padtec,
    {face:'modular',heightHint:3,familyOnly:true,caption:'PLATAFORMA DWDM'}),
  known('PADTEC','Mux/Demux',panels,
    'https://www.padtec.com.br/wp-content/uploads/2020/07/2025.05.07-Padtec-Institucional-PORT.pdf#page=16',
    {face:'opticalShelf',familyOnly:true,caption:'MULTIPLEXAÇÃO ÓPTICA'}),
  known('PADTEC','Transponder de 800 Gb/s',dc,
    'https://www.padtec.com.br/brisanet-investe-em-nova-geracao-de-transponders-de-800-gbs-da-padtec-e-se-prepara-para-a-chegada-do-5g-no-brasil/',
    {face:'opticalShelf',familyOnly:true,caption:'TRANSPONDER · 800 Gb/s'}),
  known('Fibracem','DIO FIT AC 144 FO',panels,'https://www.fibracem.com/wp-content/uploads/2020/10/FICHA_TECNICA_DIO_FIT_AC_R02-1.pdf#page=2',
    {face:'opticalShelf',heightHint:6,caption:'144 FO · SC/APC',sectionCount:6}, ['Distribuidor Óptico DIO FIT AC 144FO SC/APC - 6U','Distribuidor Ãptico DIO FIT AC 144FO SC/APC - 6U','DIO FIT AC 144FO SC/APC - 6U']),
  known('Fibracem','DIO balanceado',panels,fibracem,
    {face:'opticalShelf',familyOnly:true,caption:'DIO BALANCEADO'}),
  known('Fibracem','DIO 12 FO',panels,fibracem,
    {face:'opticalShelf',familyOnly:true,caption:'12 FO'}, ['DIO 12FO','DIO 12 fibras']),
  known('Rosenberger','DIO Office Double 72 FO',panels,'https://rsa.rosenberger.com/fileadmin/content/rsa/Downloads/Catalogo_Rosenberger_PT.pdf#page=55',
    {face:'opticalShelf',heightHint:2,caption:'OFFICE DOUBLE · 72 FO',sectionCount:2}, ['DIO 72fo Office Double','DIO Office Double']),
  known('Intelbras','DVR MHDX',dc,'https://www.intelbras.com/pt-br/gravador-de-video-multi-hd-com-32-canais-mhdx-1332',
    {face:'dvr',familyOnly:true}, ['DVR INTELBRAS MHDX','MHDX']),
  known('Delta','RT 6 kVA',dc,deltaRT,
    {face:'ups',heightHint:3,caption:'RT · 6 kVA / 6 kW'}, ['Nobreak Delta RT 6 kVA/6kW de 220V Monofásico -','RT 6kVA']),
  known('Delta','RT 3 kVA',dc,'https://www.deltapowersolutions.com/pt-br/mcis/1kva-3kva-single-phase-ups-rt-series-specifications.php',
    {face:'ups',heightHint:2,familyOnly:true,caption:'RT · 3 kVA'}, ['nobreak delta rt 3ka','RT 3kVA']),
  known('Volt','Patch Panel PoE 12 Gigabit',panels,
    'https://volt.ind.br/equipamento/patch-panel-poe-12-portas-gigabit-ethernet/',
    {face:'patchPanel',caption:'PoE GIGABIT · 12 PORTAS',sectionCount:12}, ['Patch Panel Volt Poe 12 Portas Gigabit Ethernet 12v Até 48v']),
  known('FAG','Patch Panel 12 Portas',panels,'https://www.fagsolucoes.com.br/patch-pannel',
    {face:'patchPanel',familyOnly:true,sectionCount:12}, ['PATCH PANEL FAG 12 PORTAS']),
  known('Outros','QDCC 200A',dc,'https://energia.jfaeletronicos.com/wp-content/uploads/sites/3/2021/12/manual-jfa-qdcc.pdf',
    {face:'distribution',heightHint:3,familyOnly:true,caption:'QUADRO CC · 200 A'}),
  known('DURACELL','12TE86',dc,'https://logik.com.br/download/DURACELL_Estacion%C3%A1ria_Manual_Tecnico_2020.pdf',
    {face:'battery',rating:'12 V / 86 Ah',panelColor:'#462e24'}, ['TE86','BATERIA DURACELL TE86 12V 86AH ESTACIONÁRIA','BATERIA DURACELL TE86 12V 86AH ESTACIONÃRIA']),
  known('Freedom','Bateria estacionária',dc,'https://br-freedomestacionaria-qa.clarios.com/produtos',
    {face:'battery',familyOnly:true,rating:'',panelColor:'#174539'}, ['Baterias Freedom DF200','DF200']),
  known('Delta','SR100A -48V',dc,'https://pt.linkedin.com/posts/delta-eletronics-brasil_deltaelectronics-retificador-telecom-activity-7416464117911351296-MDES',
    {face:'powerShelf',heightHint:2,caption:'SR100A · RETIFICAÇÃO CC'}, ['SR100A']),
  known('ZTE/Multilaser','ZXESM R311',dc,
    'https://www.zte.com.cn/content/dam/zte-site/res-www-zte-com-cn/mediares/zte/global/productimages/zxesm-r311/Data%20sheet%20-%20ZXESM%20R311%20Lithium-ion%20Battery%20V2.4_EN.pdf',
    {face:'powerShelf',heightHint:2,caption:'ZXESM R311 · BATERIA'}, ['bateria zte zxesm r311']),
];
