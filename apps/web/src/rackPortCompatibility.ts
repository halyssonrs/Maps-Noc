import type { Asset, Port } from './inventory';
import { cableEndpoint } from './cabling';

export type RackMedium = 'optical' | 'ethernet';
const networkOptical = new Set<Asset['kind']>(['olt','switch','router','server','equipment']);
const panels = new Set<Asset['kind']>(['dio','odf']);
const passiveOptical = new Set<Asset['kind']>([...panels,'splitter','cto','splice']);
const networkEthernet = new Set<Asset['kind']>([...networkOptical,...panels,'ont']);

/** Mirror the API's directed physical-port rule. No photo, manufacturer,
 * unregistered module, or telemetry is used to invent an interface or a link. */
function directed(a:Port,b:Port,aa:Asset,bb:Asset):RackMedium|undefined {
  if(aa.id===bb.id||aa.site_id==null||aa.site_id!==bb.site_id||a.editor_fiber_id!=null||b.editor_fiber_id!=null)return;
  const left = cableEndpoint(a).medium, right = cableEndpoint(b).medium;
  if (left === 'ethernet' || right === 'ethernet') {
    return left === right && networkEthernet.has(aa.kind) && networkEthernet.has(bb.kind) ? 'ethernet' : undefined;
  }
  if(a.kind==='pon')return aa.kind==='olt'&&a.direction==='out'&&b.kind==='optical'&&b.direction==='in'&&
    (passiveOptical.has(bb.kind)||bb.kind==='ont')?'optical':undefined;
  if(a.kind!=='optical'||b.kind!=='optical')return;
  if(networkOptical.has(aa.kind)&&networkOptical.has(bb.kind))return 'optical';
  if(networkOptical.has(aa.kind)&&panels.has(bb.kind))return b.direction==='in'||b.direction==null?'optical':undefined;
  if(panels.has(aa.kind)&&networkOptical.has(bb.kind))return a.direction==='out'||a.direction==null?'optical':undefined;
  if(passiveOptical.has(aa.kind)&&(passiveOptical.has(bb.kind)||bb.kind==='ont')&&a.direction==='out'&&b.direction==='in')return 'optical';
}

export function rackPortPair(a:Port,b:Port,aa:Asset|undefined,bb:Asset|undefined,medium:RackMedium):[Port,Port]|undefined {
  if(!aa||!bb)return;
  const forward=directed(a,b,aa,bb)===medium;
  const reverse=directed(b,a,bb,aa)===medium;
  if(!forward&&!reverse)return;
  if(forward&&!reverse)return [a,b];
  if(reverse&&!forward)return [b,a];
  // Bidirectional active interfaces, or undocumented panel face. Prefer the
  // recorded direction, otherwise stabilize the record independently of click order.
  if(a.direction==='out'&&b.direction!=='out')return [a,b];
  if(b.direction==='out'&&a.direction!=='out')return [b,a];
  return a.id<b.id?[a,b]:[b,a];
}

/** Internal continuity consumes a side of the graph but not the external jack. */
export function isRackInternalPassThrough(kind:string,a?:Port,b?:Port,asset?:Asset){
  if(!a||!b||!asset||a.asset_id!==b.asset_id||a.direction!=='in'||b.direction!=='out')return false;
  return (kind==='patch'&&['dio','odf','cto','splice'].includes(asset.kind)&&a.kind==='optical'&&b.kind==='optical')||
    (kind==='split'&&['splitter','dio'].includes(asset.kind));
}
