import { useEffect, useState } from 'react';
import { requestInventory, type EquipmentTemplate } from './inventory';

type Profile = {
  vendor:string; model:string; category:string; source:string; aliases?:string[];
  ports:[string,string,string][]; board_slots?:number; slots?:number[];
  pon_options?:number[]; variable_uplinks?:boolean; combo_labels?:string[]; note?:string;
};
const key=(s?:string|null)=>(s??'').toLowerCase().replaceAll('plus','+').replace(/[\s-]+/g,'');
const formats=['RJ45','SFP','SFP+','SFP28','QSFP+','QSFP28','XFP'] as const;
let profiles: Profile[]|undefined;
let loading: Promise<Profile[]>|undefined;
function loadProfiles(){
  if(profiles)return Promise.resolve(profiles);
  if(!loading)loading=requestInventory<Profile[]>('/port-catalog').then(value=>{
    profiles=value;return value;
  }).finally(()=>{loading=undefined;});
  return loading;
}
export function readPortPlan(form:FormData) {
  if(form.get('autoPorts')!=='yes')return undefined;
  const slots=form.getAll('boardSlot'), counts=form.getAll('boardPorts'), tech=form.getAll('boardTechnology');
  const boards=slots.flatMap((slot,i)=>String(slot)!==''&&Number(counts[i])>0?
    [{slot:Number(slot),ports:Number(counts[i]),technology:String(tech[i])}]:[]);
  const uplinks=Object.fromEntries(formats.flatMap(f=>Number(form.get('uplink-'+f))>0?[[f,Number(form.get('uplink-'+f))]]:[]));
  const variant=Number(form.get('variantPon'));
  return {boards, uplinks, combo_copper:form.getAll('comboCopper').map(String),
    ...(variant?{variant_pon_count:variant}:{})};
}

/** Plans are validated and generated on the API; the preview is read only. */
export function AutomaticPortFields(props:{
  kind:string; vendor?:string|null; model?:string|null; capacity?:number|null;
  ctoCapacity?:number|null; template?:EquipmentTemplate; existingCount?:number;
}){
  const [data,setData]=useState<Profile[]>(profiles??[]);
  const [failure,setFailure]=useState(false);
  const {kind,vendor,model,capacity,ctoCapacity,template,existingCount=0}=props;
  const eligible=['olt','switch','router','dio','odf','cto','ont'].includes(kind);
  useEffect(()=>{
    if(!eligible)return;
    let active=true;
    loadProfiles().then(rows=>{if(active)setData(rows);}).catch(()=>{if(active)setFailure(true);});
    return()=>{active=false;};
  },[eligible]);
  const category=['switch','router'].includes(kind)?'network':kind;
  const profile=data.find(p=>p.category===category&&key(p.vendor)===key(vendor)&&[p.model,...(p.aliases??[])].some(x=>key(x)===key(model)));
  const isDio=kind==='dio'||kind==='odf';
  const explicit=Boolean(template?.ports?.length)&&!isDio;
  if(!eligible||explicit)return null; // existing explicit templates keep their established behavior
  if(!profile&&!isDio&&kind!=='cto'&&kind!=='ont')return failure?<small className="inv-muted">Perfil automático indisponível. Atualize a API ou cadastre as portas manualmente.</small>:null;
  return <PortFields key={JSON.stringify([kind,vendor,model,template?.id,existingCount])} profile={profile}
    kind={kind} capacity={template?.capacity??capacity} ctoCapacity={template?.cto_capacity??ctoCapacity} existingCount={existingCount}/>;
}
function PortFields({profile,kind,capacity,ctoCapacity,existingCount}:{
  profile?:Profile;kind:string;capacity?:number|null;ctoCapacity?:number|null;existingCount:number;
}){
  const [enabled,setEnabled]=useState(existingCount===0);
  const [boards,setBoards]=useState<{id:number;slot:string;ports:string;technology:string}[]>([]);
  const [nextId,setNextId]=useState(1);
  const [variant,setVariant]=useState('');
  const isDio=kind==='dio'||kind==='odf';
  const counts=profile?.ports.reduce<Record<string,number>>((acc,[,type,form])=>{const k=type==='pon'?'PON':form;acc[k]=(acc[k]??0)+1;return acc;},{})??{};
  function edit(id:number,field:'slot'|'ports'|'technology',value:string){setBoards(current=>current.map(b=>b.id===id?{...b,[field]:value}:b));}
  return <fieldset className="inv-record" style={{gridColumn:'1 / -1'}}>
    <legend>Portas automáticas</legend>
    <label><input type="checkbox" name="autoPorts" value="yes" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Gerar portas físicas ao salvar</label>
    {existingCount>0&&<small>Já existem {existingCount} portas. O preenchimento é opcional e só completa rótulos compatíveis, sem recriar portas.</small>}
    {enabled&&<>
      {profile&&<>
        {Object.keys(counts).length>0&&<p className="inv-muted">{Object.entries(counts).map(([k,n])=>n+' '+k).join(' · ')}.</p>}
        {profile.note&&<p className="inv-muted">{profile.note}</p>}
        <small><a href={profile.source} target="_blank" rel="noopener noreferrer">Fonte de referência</a> · Confira a versão física; não representa módulos instalados.</small>
      </>}
      {profile?.pon_options&&<label>Quantidade PON da versão instalada<select name="variantPon" required value={variant} onChange={e=>setVariant(e.target.value)}>
        <option value="">Selecione a versão</option>{profile.pon_options.map(n=><option key={n} value={n}>{n} portas</option>)}
      </select></label>}
      {profile?.board_slots&&<>
        <p className="inv-muted">Chassi modular: até {profile.board_slots} placas de serviço. Adicione somente placas instaladas.</p>
        {boards.map(b=><div className="inv-grid" key={b.id}>
          <label>Slot instalado{profile.slots?<select name="boardSlot" required value={b.slot} onChange={e=>edit(b.id,'slot',e.target.value)}><option value="">Escolher</option>{profile.slots.map(slot=><option key={slot} value={slot}>{slot}</option>)}</select>:
            <input name="boardSlot" type="number" required min={0} max={63} value={b.slot} onChange={e=>edit(b.id,'slot',e.target.value)}/>}</label>
          <label>Portas da placa<select name="boardPorts" value={b.ports} onChange={e=>edit(b.id,'ports',e.target.value)}>
            {[4,8,16].map(n=><option key={n} value={n}>{n} PONs</option>)}</select></label>
          <label>Tecnologia<select name="boardTechnology" value={b.technology} onChange={e=>edit(b.id,'technology',e.target.value)}>
            <option value="gpon">GPON</option><option value="xgs-pon">XGS-PON</option><option value="pon">Combo / confirmar</option></select></label>
          <button type="button" className="inv-secondary" onClick={()=>setBoards(current=>current.filter(x=>x.id!==b.id))}>Remover placa</button>
        </div>)}
        <button type="button" className="inv-secondary" disabled={boards.length>=profile.board_slots} onClick={()=>{
          setBoards(current=>[...current,{id:nextId,slot:'',ports:'16',technology:'gpon'}]);setNextId(n=>n+1);
        }}>Adicionar placa PON instalada</button>
      </>}
      {profile?.variable_uplinks&&<details><summary>Uplinks das placas instaladas</summary><p className="inv-muted">Informe a quantidade de conectores físicos realmente presentes.</p>
        <div className="inv-grid">{formats.map(f=><label key={f}>{f}<input name={'uplink-'+f} type="number" min={0} max={32} defaultValue={0}/></label>)}</div></details>}
      {Boolean(profile?.combo_labels?.length)&&<details><summary>Portas combo: escolher mídia RJ45</summary><p className="inv-muted">Desmarcada = óptica. Um único registro por posição combo.</p>
        {profile!.combo_labels!.map(label=><label key={label}><input type="checkbox" name="comboCopper" value={label}/> {label} em RJ45</label>)}</details>}
      {isDio&&<p>{capacity?capacity+' posições, '+2*capacity+' pontas ópticas com continuidade automática.':'Informe a capacidade física do DIO (FO).'} Não cria cabo externo.</p>}
      {kind==='cto'&&<p>{ctoCapacity?ctoCapacity+' saídas mais entrada óptica.':'Informe a capacidade real da CTO.'} Não cria fusões nem splitter.</p>}
      {kind==='ont'&&<p>Entrada óptica PON; demais interfaces somente se definidas no catálogo de modelo.</p>}
    </>}
  </fieldset>;
}
