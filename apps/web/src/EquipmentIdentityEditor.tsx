import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Save, X } from 'lucide-react';
import { NetworkPanelPicker } from './NetworkPanelPicker';
import { findNetworkPanel } from './networkPanelCatalog';
import { findOltPanel, oltPanelCatalog } from './oltPanelCatalog';
import { EquipmentPhoto } from './EquipmentPhoto';
import { AutomaticPortFields, readPortPlan } from './AutomaticPortFields';
import { requestInventory, type Asset, type EquipmentTemplate } from './inventory';

/** Editing an existing physical unit is never a second registration. */
export function EquipmentIdentityEditor({ asset, template, existingCount = 0, onClose, onSaved }: {
  asset: Asset; template?:EquipmentTemplate; existingCount?:number; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(asset.name || asset.code);
  const [vendor, setVendor] = useState(asset.vendor ?? '');
  const [model, setModel] = useState(asset.model ?? '');
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  // Do not replace the physical identity behind an existing catalog link.
  const linked = asset.template_id != null;
  const identity = {kind: asset.kind, vendor, model};
  const oltPanel = findOltPanel(identity);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setFailure('');
    try {
      const payload: Record<string, unknown> = { name: name.trim() };
      if (!linked) {
        payload.vendor = vendor.trim() || null;
        payload.model = model.trim() || null;
      }
      const plan = readPortPlan(new FormData(event.currentTarget));
      if (plan) payload.port_plan = plan;
      await requestInventory(`/assets/${asset.id}`, {method:'PATCH', body:JSON.stringify(payload)});
      await onSaved();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível editar o equipamento.');
    } finally {
      setPending(false);
    }
  }
  return <dialog ref={dialog} className="pop-modal" aria-labelledby="edit-identity-title"
    onCancel={event => {event.preventDefault(); if (!pending) onClose();}}
    onKeyDown={event => {if (event.key === 'Escape') event.stopPropagation();}}>
    <header className="pop-modal-head"><div><h3 id="edit-identity-title">Editar equipamento</h3>
      <p>Atualize o cadastro existente sem criar outra unidade.</p></div>
      <button type="button" className="plain-button" disabled={pending} aria-label="Fechar" onClick={onClose}><X size={18}/></button>
    </header>
    <form onSubmit={submit}>
      <div className="pop-modal-body">
        <div className="pop-form-grid">
          <label>Código da unidade<input readOnly value={asset.code}/></label>
          <label>Nome<input required maxLength={180} value={name} onChange={event=>setName(event.target.value)}/></label>
          {!linked && (asset.kind === 'switch' || asset.kind === 'router') &&
            <NetworkPanelPicker kind={asset.kind} selected={findNetworkPanel(identity)} onChoose={profile=>{
              if (profile) {setVendor(profile.vendor);setModel(profile.model);}
            }}/>}
          {!linked && asset.kind === 'olt' && <>
            <label>Modelos de referência<select value={oltPanel ? oltPanel.vendor+'/'+oltPanel.model : ''}
              onChange={event=>{
                const p=oltPanelCatalog.find(p=>p.vendor+'/'+p.model===event.target.value);
                if(p){setVendor(p.vendor);setModel(p.model);}
              }}>
              <option value="">Escolher fabricante e modelo</option>
              {oltPanelCatalog.map(p=><option key={p.vendor+'/'+p.model} value={p.vendor+'/'+p.model}>{p.vendor} · {p.model}</option>)}
            </select></label>
            {oltPanel && <EquipmentPhoto template={{panel:oltPanel}} className="olt-picker-photo" alt={oltPanel.vendor+' '+oltPanel.model}/>}
          </>}
          <label>Fabricante<input maxLength={180} readOnly={linked} value={vendor} onChange={event=>setVendor(event.target.value)}/></label>
          <label>Modelo<input maxLength={180} readOnly={linked} value={model} onChange={event=>setModel(event.target.value)}/></label>
        </div>
        {linked ? <p className="pop-muted">Fabricante e modelo vinculados ao catálogo. Revise o vínculo antes de alterar a identidade física.</p> :
          <p className="pop-muted">Selecione o modelo real para exibir a imagem frontal. Preserva código, cabos, posição e altura; as portas existentes não são sobrescritas.</p>}
        <AutomaticPortFields kind={asset.kind} vendor={vendor} model={model} template={template} capacity={asset.capacity}
          ctoCapacity={asset.cto_capacity} existingCount={existingCount} existingAsset/>
        {failure && <p className="pop-error" role="alert">{failure}</p>}
      </div>
      <div className="pop-form-actions">
        <button type="button" className="inv-secondary" disabled={pending} onClick={onClose}>Cancelar</button>
        <button type="submit" className="inv-primary" disabled={pending}><Save size={16}/> {pending?'Salvando…':'Salvar equipamento'}</button>
      </div>
    </form>
  </dialog>;
}
