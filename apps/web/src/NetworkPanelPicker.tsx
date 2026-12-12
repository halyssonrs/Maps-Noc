import { useState } from 'react';
import { EquipmentPhoto } from './EquipmentPhoto';
import { networkPanelCatalog, type NetworkPanelProfile } from './networkPanelCatalog';

/** The reference picker supplies metadata, not a template ID or fabricated ports. */
export function NetworkPanelPicker({kind,onChoose,selected}:{kind:'router'|'switch';onChoose:(p:NetworkPanelProfile|undefined)=>void;selected?:NetworkPanelProfile}){
  const [query,setQuery]=useState('');
  const list=networkPanelCatalog.filter(p=>p.kind===kind || p===selected).filter(p=>
    p===selected||[p.vendor,p.model,...(p.aliases??[])].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const key=(p:NetworkPanelProfile)=>p.vendor+'/'+p.model;
  return <>
    <label>Buscar imagem de referência<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Ex.: S6730-H48X6C, CCR2116" /></label>
    <label>Modelos de referência<select value={selected?key(selected):''} onChange={e=>{
      const value=e.currentTarget.value;
      const profile=networkPanelCatalog.find(p=>key(p)===value);
      onChoose(profile);
    }}>
      <option value="">Escolher fabricante e modelo</option>
      {list.map(p=><option key={key(p)} value={key(p)}>{p.vendor} · {p.model}{p.units?' · '+p.units+'U':''}</option>)}
    </select></label>
    {selected&&<EquipmentPhoto template={{networkPanel:selected}} className="olt-picker-photo" alt={selected.vendor+' '+selected.model} />}
    <p className="inv-muted">A referência visual não cria portas. Cadastre as interfaces reais ou importe do NetBox.</p>
  </>;
}
