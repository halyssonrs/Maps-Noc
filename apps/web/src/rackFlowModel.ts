import type { Inventory, Port } from './inventory';
import type { PortLeds, TrafficReading } from './PortLed';
const active = new Set(['olt','switch','router','ont','server','equipment']);
const passive = new Set(['dio','odf','cto','splice','splitter']);
export type Flow = {state:'up'|'down'|'unknown'; forward:TrafficReading|null; reverse:TrafficReading|null;
  capacity:number|null; a:string;b:string; partial:boolean; conflicting:boolean};
export function cableFlows(data:Inventory,leds:PortLeds) {
  const ports=new Map(data.ports.map(p=>[p.id,p])),assets=new Map(data.assets.map(a=>[a.id,a]));
  const map=new Map<number,Flow>();
  const label=(p?:Port)=>p?`${assets.get(p.asset_id)?.code??'Equipamento'} · ${p.label}`:'Porta não identificada';
  for(const link of data.links){
    if(link.kind==='split')continue;
    const a=ports.get(link.upstream_port_id),b=ports.get(link.downstream_port_id);
    if(!a||!b||a.asset_id===b.asset_id||a.editor_fiber_id!=null||b.editor_fiber_id!=null)continue;
    const aa=assets.get(a.asset_id),bb=assets.get(b.asset_id);
    const aActive=active.has(aa?.kind??''),bActive=active.has(bb?.kind??'');
    const aPassive=passive.has(aa?.kind??''),bPassive=passive.has(bb?.kind??'');
    const aState=aActive?leds.states.get(a.id):undefined,bState=bActive?leds.states.get(b.id):undefined;
    const state:Flow['state']=leds.mode!=='live'?'unknown':aState==='offline'||bState==='offline'?'down':
      ((aActive&&aState==='online'||aPassive)&&(bActive&&bState==='online'||bPassive)&&(aActive||bActive))?'up':'unknown';
    const speedA=aActive?a.cabling?.speed:null,speedB=bActive?b.cabling?.speed:null;
    const speed=(aActive&&bActive)?(speedA&&speedB&&speedA===speedB?speedA:null):speedA??speedB;
    const capacity=speed&&Number.isFinite(speed)&&speed>0?speed*1e9:null;
    let conflicting=false;
    function read(id:number,dir:'rx'|'tx') {return leds.traffic?.get(`${id}:${dir}`)??null;}
    function choose(tx:TrafficReading|null,rx:TrafficReading|null) {
      if(tx&&rx&&((tx.bps===0)!==(rx.bps===0))){conflicting=true;return null;}
      const result=tx??rx;
      if(result&&capacity&&result.bps>capacity*1.05){conflicting=true;return null;}
      return result;
    }
    const forward=state==='up'?choose(aActive?read(a.id,'tx'):null,bActive?read(b.id,'rx'):null):null;
    const reverse=state==='up'?choose(bActive?read(b.id,'tx'):null,aActive?read(a.id,'rx'):null):null;
    map.set(link.id,{state,forward,reverse,capacity,a:label(a),b:label(b),partial:!(aActive&&bActive),conflicting});
  }
  return map;
}
export function flowDuration(rate:number,capacity:number|null) {
  return capacity?3.4-2.6*Math.min(1,rate/capacity):1.8;
}
export function prettyRate(rate:number){
  return rate>=1e9?`${(rate/1e9).toLocaleString('pt-BR',{maximumFractionDigits:2})} Gbps`:
    rate>=1e6?`${(rate/1e6).toLocaleString('pt-BR',{maximumFractionDigits:2})} Mbps`:
    rate>=1e3?`${(rate/1e3).toLocaleString('pt-BR',{maximumFractionDigits:2})} Kbps`:`${rate.toLocaleString('pt-BR',{maximumFractionDigits:2})} bps`;
}

/** The main leg follows the stored A→B order. The RX leg is drawn
 * from the active port to its second DIO position, with packets in reverse. */
export function duplexBranches(flow: Flow | undefined, activeIsA: boolean) {
  return flow ? {
    tx: { ...flow, forward: activeIsA ? flow.forward : null, reverse: activeIsA ? null : flow.reverse },
    rx: { ...flow, forward: null, reverse: activeIsA ? flow.reverse : flow.forward },
  } : undefined;
}
