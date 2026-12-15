import { useEffect, useState } from 'react';
import { netboxRequest, netBoxObjectLabels } from './netbox';

interface ResetSite {id:number;name:string;state:'active'|'archived'|'missing'}
interface ResetItem {
  type:string;netbox_id:number;local_id:number|null;title:string;
  action:'archive'|'unlink'|'reference'|'preserve';reason:string;
}
interface ResetPlan {site_ids:number[];token:string;counts:Record<string,number>;changes:number;items:ResetItem[]}
const actionLabel={archive:'Enviar à lixeira',unlink:'Liberar vínculo',reference:'Remover referência NetBox',preserve:'Preservar'};

export function NetBoxReset({onApplied}:{onApplied:()=>Promise<void>}) {
  const [sites,setSites]=useState<ResetSite[]>([]);
  const [selected,setSelected]=useState<number[]>([]);
  const [plan,setPlan]=useState<ResetPlan|null>(null);
  const [confirmation,setConfirmation]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  async function load() {
    try { setSites((await netboxRequest<{items:ResetSite[]}>('/reset/sites')).items); }
    catch(e) {setError(e instanceof Error?e.message:'Não foi possível listar POPs vinculados.');}
  }
  useEffect(()=>{ void load(); },[]);
  function select(id:number) {
    setSelected(current=>current.includes(id)?current.filter(i=>i!==id):[...current,id]);
    setPlan(null);setConfirmation('');setNotice('');
  }
  async function preview() {
    setError('');setNotice('');setPlan(null);setConfirmation('');setBusy(true);
    try {setPlan(await netboxRequest<ResetPlan>('/reset/preview',{method:'POST',body:JSON.stringify({site_ids:selected})}));}
    catch(e){setError(e instanceof Error?e.message:'Falha na prévia de limpeza.');}
    finally{setBusy(false);}
  }
  async function apply() {
    if(!plan||confirmation!=='LIMPAR'||!plan.changes||busy)return;
    setBusy(true);setError('');setNotice('');
    try {
      const result=await netboxRequest<{changes:number}>('/reset/apply',{method:'POST',body:JSON.stringify({
        site_ids:plan.site_ids,token:plan.token,confirmation
      })});
      setNotice(`Limpeza concluída: ${result.changes} alterações locais. Gere uma nova prévia em Importar; o coletor aguardará confirmação do POP.`);
      setPlan(null);setConfirmation('');setSelected([]);
      await load(); await onApplied();
    }catch(e){setError(e instanceof Error?e.message:'Limpeza não aplicada.');setPlan(null);setConfirmation('');}
    finally{setBusy(false);}
  }
  return <section className="netbox-card" aria-label="Limpar importação NetBox">
    <strong>Limpar e reimportar</strong>
    <p className="inv-muted">Envia à lixeira somente equipamentos/racks cuja criação pelo NetBox foi comprovada, sem dependências ou edições locais. Libera vínculos ausentes/arquivados elegíveis. POPs ativos, modelos compartilhados, cadastros manuais e conexões locais são preservados. Nada é excluído no NetBox.</p>
    <p className="inv-muted">Faça backup antes de confirmar. A sincronização automática desse POP aguarda nova importação confirmada.</p>
    {error&&<p className="inv-error" role="alert">{error}</p>}
    {notice&&<p className="inv-success" role="status">{notice}</p>}
    <div className="netbox-card-head"><strong>Escolha os POPs vinculados (até 20)</strong><span>{selected.length} de {sites.length}</span></div>
    <div className="netbox-sites">{sites.map(site=><label key={site.id} className="netbox-site-row">
      <input type="checkbox" checked={selected.includes(site.id)} onChange={()=>select(site.id)} disabled={busy}/>
      <span>{site.name} {site.state!=='active'&&<small> · {site.state==='archived'?'Na lixeira':'Ausente'}</small>}</span>
    </label>)}</div>
    {!sites.length&&<p className="inv-muted">Nenhum POP vinculado.</p>}
    <button type="button" className="inv-secondary netbox-block" disabled={!selected.length||selected.length>20||busy} onClick={()=>void preview()}>Gerar prévia de limpeza</button>
    {plan&&<>
      <div className="netbox-status-grid">
        <span>Lixeira: {plan.counts.archive??0}</span><span>Vínculos: {plan.counts.unlink??0}</span>
        <span>Referências NetBox: {plan.counts.reference??0}</span><span>Preservados: {plan.counts.preserve??0}</span>
      </div>
      <div className="netbox-table-wrap"><table className="netbox-table"><thead><tr><th>Item</th><th>Ação</th><th>Motivo</th></tr></thead>
        <tbody>{plan.items.map(i=><tr key={i.type+'-'+i.netbox_id}><td>{i.title}<br/><small>{netBoxObjectLabels[i.type]??i.type}</small></td>
          <td>{actionLabel[i.action]}</td><td>{i.reason}</td></tr>)}</tbody></table></div>
      {!!plan.changes&&<label className="inv-form">Após revisar e fazer backup, digite LIMPAR para confirmar
        <input value={confirmation} onChange={e=>setConfirmation(e.target.value)} disabled={busy} /></label>}
      <button type="button" className="inv-danger netbox-block" disabled={confirmation!=='LIMPAR'||!plan.changes||busy} onClick={()=>void apply()}>Confirmar limpeza local</button>
    </>}
  </section>;
}
