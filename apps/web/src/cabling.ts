import type { EquipmentTemplate, Port } from './inventory';

export interface CablingEndpoint {
  medium:'optical'|'ethernet'; mode:string|null; form:string|null; connector:string|null;
  speed:number|null; rates?:number[]; module:boolean; issue:string|null;
}
export interface CablingModel {
  medium:'optical'|'ethernet'; mode:string|null; form:string|null; a:string|null; z:string|null; speed:number|null;
}
const legacy = (port:Port):CablingEndpoint => ({
  medium:port.kind==='ethernet'?'ethernet':'optical',mode:port.kind==='pon'?'OS2':null,form:port.kind==='pon'?'SIMPLEX':null,connector:null,speed:null,module:false,
  issue:port.module_profile_code?'Atualize a API para validar o módulo selecionado.':null,
});
export function cableEndpoint(port:Port):CablingEndpoint {return port.cabling??legacy(port);}
export function copperModuleProfile(code?: string | null) {
  return code === 'ETH-SFP-RJ45' || code === 'ETH-SFPPLUS-RJ45';
}
export function hasCopperModule(port: Port) {
  const link = cableEndpoint(port);
  return port.kind === 'optical' && link.medium === 'ethernet' && link.module && !link.issue;
}
function copperCableSpeed(a: CablingEndpoint, b: CablingEndpoint | null) {
  if (a.rates || b?.rates) {
    const left = a.rates ?? (a.speed ? [a.speed] : []);
    const right = b?.rates ?? (b?.speed ? [b.speed] : []);
    const common = left.length && right.length ? left.filter(rate => right.includes(rate)) : left.length ? left : right;
    return common.length ? Math.max(...common) : null;
  }
  return Math.max(a.speed ?? 0, b?.speed ?? 0);
}
export function cordCompatible(first:Port, second:Port|undefined, model:EquipmentTemplate|undefined):boolean {
  const a=cableEndpoint(first), b=second?cableEndpoint(second):null, m=model?.cabling??null;
  if(a.issue||b?.issue||b&&a.medium!==b.medium)return false;
  if(a.medium==='ethernet'){
    const speed=copperCableSpeed(a,b);
    if(speed===null)return false;
    return !model ? !speed : Boolean(m?.medium==='ethernet' && (m.speed??0)>=speed);
  }
  if(!model)return false;
  const configured=a.module||Boolean(b?.module);
  if(b&&configured&&(!a.connector||!b.connector))return false;
  if(a.speed&&b?.speed&&a.speed!==b.speed)return false;
  if(!m)return !configured&&!a.connector&&!b?.connector;
  if(m.medium!=='optical'||!m.mode||!m.form)return false;
  for(const end of b?[a,b]:[a]){
    if(end.mode==='OS2'&&m.mode!=='OS2')return false;
    if(end.mode==='MMF'&&(!m.mode.startsWith('OM')||(end.speed??0)>=25&&!['OM3','OM4','OM5'].includes(m.mode)))return false;
    if(end.form==='MPO'&&!m.form.startsWith('MPO-12F-TIPO-'))return false;
    if(end.form&&end.form!=='MPO'&&end.form!==m.form)return false;
  }
  if(a.form==='MPO'&&b?.form==='MPO'&&m.form!=='MPO-12F-TIPO-B')return false;
  return [[m.a,m.z],[m.z,m.a]].some(([left,right])=>(!a.connector||a.connector===left)&&(!b?.connector||b.connector===right));
}
export function isCableModel(model:EquipmentTemplate,medium:'optical'|'ethernet') {
  return model.kind==='patch_cord'&&(model.ports?.length??0)>=2&&model.ports.every(p=>p.kind===medium)
    && (medium==='optical'||model.cabling?.medium==='ethernet');
}
