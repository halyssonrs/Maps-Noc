import { visualModelKeys } from './equipmentModelIdentity';
// Device front elevations: exact identities, bundled CC0 community images
// when available; original reference artwork for the remaining models.
export interface NetworkPanelProfile {
  vendor: 'Huawei' | 'MikroTik' | 'Grandstream';
  model: string;
  kind: 'switch' | 'router';
  units: number | null; // null: desktop/chassis mounting kit not assumed
  reference: string;
  file?: string;
  communityPath?: string;
  aliases?: string[];
  /** Reference artwork only; these are NOT registered ports. */
  layout?: { copper: number; sfp: number; qsfp: number; sfp28?: number; lcd?: boolean; compact?: boolean; poe?: boolean };
}
const upstream='https://github.com/netbox-community/devicetype-library/blob/b94591e4d788b348ad3dfe972a8cbc88b223e74a/';
const mtRouter='https://manual.mikrotik.com/hardware/ethernet-routers/';
const mtSwitch='https://mikrotik.com/products/group/switches';
const hwH='https://e.huawei.com/br/products/switches/campus-switches/s6730-h';
const hw25='https://e.huawei.com/br/products/switches/campus-switches/s6730-h-25ge';
const hwV2='https://e.huawei.com/id/products/switches/campus-switches/s6730-h-v2-10g';
const hwS='https://e.huawei.com/br/products/switches/campus-switches/s6730-s';
const hwPrev='https://e.huawei.com/en/material/MaterialDownload?language=en&materialid=8e64c6157a9648ad9b0eaafda1190a1d';
type Layout=NonNullable<NetworkPanelProfile['layout']>;
function actual(vendor:NetworkPanelProfile['vendor'], model:string, kind:NetworkPanelProfile['kind'], slug:string, ext:string, reference:string, units:number|null=1, aliases:string[]=[]):NetworkPanelProfile {
  const stem=vendor.toLowerCase()+'-'+slug;
  return {vendor,model,kind,units,reference,aliases,file:stem+'.webp',
    communityPath:'elevation-images/'+vendor+'/'+stem+'.front.'+ext};
}
function drawing(vendor:NetworkPanelProfile['vendor'],model:string,kind:NetworkPanelProfile['kind'],reference:string,layout:Layout,units:number|null=1,aliases:string[]=[]):NetworkPanelProfile{
  return {vendor,model,kind,units,reference,layout,aliases};
}
const mw=(model:string,slug:string,ext:string,url=mtRouter,kind:NetworkPanelProfile['kind']='router',units:number|null=1,aliases:string[]=[])=>actual('MikroTik',model,kind,slug,ext,url,units,aliases);
const hw=(model:string,slug:string,url:string,aliases:string[]=[])=>actual('Huawei',model,'switch',slug,'png',url,1,['CloudEngine '+model,'Huawei '+model,...aliases]);
const hd=(model:string,reference:string,sfp:number,qsfp:number,sfp28=0)=>drawing('Huawei',model,'switch',reference,{copper:0,sfp,qsfp,sfp28},1,['CloudEngine '+model,'Huawei '+model]);
const md=(model:string,reference:string,copper:number,sfp:number,qsfp:number,lcd=false,kind:NetworkPanelProfile['kind']='router',units:number|null=1,extra:Partial<Layout>={})=>drawing('MikroTik',model,kind,reference,{copper,sfp,qsfp,lcd,...extra},units);
export const networkPanelCatalog:NetworkPanelProfile[]=[
  drawing('Grandstream','GWN7802P','switch','https://documentation.grandstream.com/knowledge-base/gwn780x-series-technical-specifications',
    {copper:16,sfp:2,qsfp:0,poe:true},1,
    ['Switch Gerenciável Grandstream Layer, 2 Portas Plus + POE 40Gbps, 16 Portas, preto - GWN7802P',
      'Switch GerenciÃ¡vel Grandstream Layer, 2 Portas Plus + POE 40Gbps, 16 Portas, preto - GWN7802P']),
  // Confirmed descriptive NetBox alias for this exact chassis. Do not strip
  // arbitrary speed/revision suffixes from other models.
  hw('S6730-H24X6C','s6730-h24x6c',hwH,['Switch Huawei CloudEngine S6730-H24X6C 100GB']),
  hw('S6730-H48X6C','s6730-h48x6c',hwH),
  hw('S6730-H24X4Y4C','s6730-h24x4y4c',hw25),
  hw('S6730-H28X6CZ-TV2','s6730-h28x6cz-tv2',hwV2),
  hw('S6730-H48Y6C-V2','s6730-h48y6c-v2','https://info.support.huawei.com/info-finder/vue/en/enterprise/openSearch?keyword=S6730-H48Y6C-V2'),
  hw('S6730-S24X6Q','s6730-s24x6q',hwS),
  hw('S6720-30C-EI-24S-AC','s6720-30c-ei-24s-ac',hwPrev),
  hd('S6720-30C-EI-24S-DC',hwPrev,24,2),
  hd('S6720-54C-EI-48S-AC',hwPrev,48,2),
  hd('S6720-54C-EI-48S-DC',hwPrev,48,2),
  hd('S6720S-26Q-EI-24S-AC',hwPrev,24,2),
  hd('S6730-H28Y4C',hw25,0,4,28),
  hd('S6730-H24X6C-V2',hwV2,24,6),
  hd('S6730-H48X6C-V2',hwV2,48,6),
  mw('CCR1009-7G-1C-1S+','ccr1009-7g-1c-1s-plus','png'),
  mw('CCR1016-12S-1S+','ccr1016-12s-1s-plus','png'),
  mw('CCR2004-16G-2S+','ccr2004-16g-2s-plus','jpg','https://mikrotik.com/product/ccr2004_16g_2splus'),
  mw('CCR2004-1G-12S+2XS','ccr2004-1g-12s-plus-2xs','png'),
  mw('CCR2116-12G-4S+','ccr2116-12g-4s-plus','png','https://mikrotik.com/product/ccr2116_12g_4splus'),
  mw('CCR2216-1G-12XS-2XQ','ccr2216-1g-12xs-2xq','png','https://mikrotik.com/product/ccr2216_1g_12xs_2xq'),
  mw('CRS317-1G-16S+RM','crs317-1g-16s-plus-rm','png','https://mikrotik.com/product/crs317_1g_16s_rm','switch',1,['CRS317-1G-16S+']),
  mw('CRS326-24G-2S+RM','crs326-24g-2s-plus-rm','jpg','https://mikrotik.com/product/CRS326-24G-2SplusRM','switch'),
  mw('CRS328-24P-4S+RM','crs328-24p-4s-plus-rm','png',mtSwitch,'switch'),
  mw('CRS418-8P-8G-2S+RM','crs418-8p-8g-2s-plus-rm','png',mtSwitch,'switch'),
  mw('RB4011iGS+RM','rb4011igs-plus-rm','png',mtRouter),
  mw('CRS112-8P-4S-IN','crs112-8p-4s-in','jpg',mtSwitch,'switch',null),
  mw('CRS309-1G-8S+IN','crs309-1g-8s-plus-in','png',mtSwitch,'switch',null),
  mw('CSS318-16G-2S+IN','css318-16g-2s-plus-in','png',mtSwitch,'switch',null),
  mw('RB2011UiAS-2HnD','rb2011uias-2hnd','png',mtRouter,'router',null),
  mw('hEX S','hex-s','jpg','https://mikrotik.com/product/hex_s','router',null,['RB760iGS']),
  mw('hEX','hex','jpg','https://mikrotik.com/product/RB750Gr3','router',null,['RB750Gr3','Router board 750 GR3','RouterBOARD 750Gr3']),
  md('CCR1016-12G',mtRouter,12,0,0,true),
  md('CCR1036-12G-4S','https://mikrotik.com/product/CCR1036-12G-4S-149',12,4,0,true),
  md('CCR1036-12G-4S-EM','https://mikrotik.com/product/CCR1036-12G-4S-EM',12,4,0,true),
  md('CCR1036-8G-2S+','https://mikrotik.com/product/CCR1036-8G-2Splus',8,2,0,true),
  md('CCR1036-8G-2S+EM',mtRouter,8,2,0,true),
  md('CCR1072-1G-8S+',mtRouter,1,8,0,true),
  md('CRS326-24S+2Q+RM','https://mikrotik.com/product/crs326_24s_2q_rm',1,24,2,false,'switch'),
  md('CRS226-24G-2S+RM','https://mikrotik.com/product/CRS226-24G-2SplusRM',24,2,0,true,'switch'),
  drawing('MikroTik','CRS354-48G-4S+2Q+RM','switch','https://mikrotik.com/product/crs354_48g_4splus2qplusrm',
    {copper:48,sfp:4,qsfp:2},1,['CRS354-48G-4S+2Q-RM']),
  md('CRS354-48P-4S+2Q+RM',mtSwitch,48,4,2,false,'switch',1,{poe:true}),
  drawing('MikroTik','CRS518-16XS-2XQ-RM','switch','https://mikrotik.com/product/crs518_16xs_2xq',{copper:1,sfp:0,qsfp:2,sfp28:16},1,['CRS518-16XS-2XQ']),
  md('RB3011UiAS-RM',mtRouter,10,1,0,true),
  md('RB1100AHx4',mtRouter,13,0,0),
  md('RB5009UG+S+IN',mtRouter,8,1,0,false,'router',null,{compact:true}),
  md('RB5009UPr+S+IN',mtRouter,8,1,0,false,'router',null,{compact:true,poe:true}),
];
const normalize=(s?:string|null)=>(s??'').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
const index = new Map<string,NetworkPanelProfile>();
for(const profile of networkPanelCatalog){
  const aliases=[profile.model,...(profile.aliases??[])];
  // Some NetBox YAML stores '+' as the word 'Plus'. Accept only that
  // deterministic spelling of an exact model, never a family alone.
  for(const name of aliases){
    index.set(normalize(profile.vendor)+'\0'+normalize(name),profile);
    if(name.includes('+')) index.set(normalize(profile.vendor)+'\0'+normalize(name.replaceAll('+','-plus-').replace(/-+/g,'-').replace(/-$/,'')),profile);
  }
}
export function findNetworkPanel(equipment:{kind:string;vendor?:string|null;model?:string|null}){
  // Logical role can be router or switch; the recorded physical identity wins.
  if(equipment.kind!=='switch'&&equipment.kind!=='router')return;
  return visualModelKeys(equipment.vendor, equipment.model, equipment.kind).map(key => index.get(key)).find(Boolean);
}
export function networkPanelSource(profile:NetworkPanelProfile){return profile.communityPath?upstream+profile.communityPath:undefined;}
