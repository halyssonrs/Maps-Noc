import type { CSSProperties } from 'react';
import { flowDuration,prettyRate,type Flow } from './rackFlowModel';
import './rackFlow.css';

export function FlowPulses({flow,d,enabled}:{flow?:Flow;d:string;enabled:boolean}){
  if(!enabled||!flow||flow.state!=='up')return null;
  return <>{([['forward',flow.forward],['reverse',flow.reverse]] as const).map(([dir,rate])=>rate&&rate.bps>0?
    <path key={dir} d={d} pathLength={100} vectorEffect="non-scaling-stroke" className="rack-flow-pulse"
      data-flow-direction={dir} style={{'--flow-duration':`${flowDuration(rate.bps,flow.capacity)}s`} as CSSProperties} aria-hidden="true"/>:null)}</>;
}
export function FlowLegend({enabled,onChange}:{enabled:boolean;onChange:(v:boolean)=>void}){
  return <div className="rack-flow-legend" aria-label="Legenda do tráfego dos cordões">
    <label><input type="checkbox" checked={enabled} onChange={e=>onChange(e.target.checked)}/> Animar tráfego real</label>
    <span data-flow-state="up">UP · pulsos somente com taxa positiva</span>
    <span data-flow-state="down">DOWN · parado</span><span data-flow-state="unknown">Sem estado válido</span>
    <small>Dados do Zabbix; verde sem pulsos não comprova tráfego zero. Clique em um cordão para inspecionar.</small>
  </div>;
}
export function FlowDetail({flow,onClose}:{flow:Flow;onClose:()=>void}){
  const status=flow.state==='down'?'DOWN observado':flow.state==='unknown'?'Sem estado válido':'UP observado';
  return <section className="rack-wire-info" aria-label="Tráfego do cordão">
    <strong>{flow.a} ↔ {flow.b}</strong><button className="plain-button" type="button" onClick={onClose} aria-label="Fechar tráfego do cordão">×</button>
    <p>{status}{flow.partial?' · medição somente na ponta ativa documentada':''}</p>
    {([['A → B',flow.forward],['B → A',flow.reverse]] as const).map(([label,rate])=><p key={label}>
      {label}: <strong>{rate?prettyRate(rate.bps):'Sem taxa válida'}</strong>{rate&&` · ${rate.direction.toUpperCase()} observado na ponta ${(label==='A → B')===(rate.direction==='tx')?'A':'B'}`}</p>)}
    {flow.conflicting&&<p>Leituras divergentes ou fora da capacidade nominal; direção sem animação.</p>}
    {flow.capacity&&flow.state==='up'?<small>Referência nominal {prettyRate(flow.capacity)}; não representa a velocidade negociada.</small>:<small>Sem capacidade nominal confirmada; pulsos têm velocidade fixa.</small>}
  </section>;
}
