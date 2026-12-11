import { useState, type FormEvent } from 'react';
import { FiberSwatch } from './CableInterior';
import { cableFiberLayout } from './cableLayout';
import { requestInventory, type CableRecord, type Inventory } from './inventory';

interface Preview {
  token: string; box_id: number; box_code: string; continuation_code: string;
  strands: number; cut_strands: number[]; continuous_count: number; connected_preserved: number;
  length_a: number; length_z: number; offset_m: number; reserve_a: number; reserve_z: number;
  measured_a: number | null; measured_z: number | null;
}

export function SangriaPanel({ data, cable, onDone, onCancel }: {
  data: Inventory; cable: CableRecord; onDone: (id: number) => Promise<void>; onCancel: () => void;
}) {
  const boxes = data.assets.filter(asset => ['cto','splice'].includes(asset.kind) &&
    ![cable.origin_asset_id,cable.destination_asset_id].includes(asset.id));
  const [box, setBox] = useState('');
  const [code, setCode] = useState(`${cable.code.slice(0,76)}-Z`);
  const [cut, setCut] = useState<number[]>([]);
  const [reserve, setReserve] = useState('');
  const [measured, setMeasured] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(false);
  const fibers = data.fibers.filter(fiber => fiber.cable_id === cable.id);
  const template = data.cable_templates.find(model => model.id === cable.template_id);
  const layout = [...cableFiberLayout(cable,template,fibers)];
  const linked = new Set(data.links.filter(link => link.fiber_id != null).map(link => link.fiber_id));
  // A fiber may have a locally registered fusion but not its remote edge yet.
  const used = new Set(data.links.flatMap(link => link.continuous ? [] : [link.upstream_port_id,link.downstream_port_id]));
  for (const port of data.ports) if (used.has(port.id) && port.editor_fiber_id) linked.add(port.editor_fiber_id);
  const change = () => { setPreview(null); setError(''); };
  const fmt = (value: number) => value.toLocaleString('pt-BR', {maximumFractionDigits:2}) + ' m';
  async function run(event: FormEvent, commit: boolean) {
    event.preventDefault();
    if (busy || applied || !box || !cut.length || !code.trim() || (commit && !preview)) return;
    setBusy(true); setError('');
    const body = { box_id:Number(box), continuation_code:code.trim(), cut_strands:[...cut].sort((a,b)=>a-b),
      measured_a: cable.measured_m == null ? null : Number(measured),
      reserve_a: cable.reserve_m ? Number(reserve) : 0, ...(commit ? {token:preview!.token} : {}) };
    try {
      const result = await requestInventory<Preview>(`/cables/${cable.id}/sangria${commit ? '' : '/preview'}`,
        {method:'POST',body:JSON.stringify(body)});
      if (commit) { setApplied(true); await onDone(result.box_id); }
      else setPreview(result);
    } catch (failure) {
      setPreview(null);
      setError(failure instanceof Error ? failure.message : 'Não foi possível registrar a sangria.');
    } finally { setBusy(false); }
  }
  return <section className="inv-record inv-stack sangria-panel" aria-label="Sangria do cabo">
    <h3>Sangria seletiva do cabo</h3>
    <p className="inv-muted">Escolha a caixa intermediária no traçado e somente as fibras que foram abertas para derivação.
      A continuidade das outras fibras será registrada sem fusão; ligações já existentes não serão cortadas.</p>
    {!boxes.length && <p className="inv-error">Cadastre uma CTO ou caixa de emenda intermediária no mapa primeiro.</p>}
    {(!fibers.length || fibers.length > 144) && <p className="inv-error">Cadastre de 1 a 144 fibras antes da sangria.</p>}
    <form className="inv-form" onSubmit={event => void run(event,false)}>
      <label>Caixa intermediária<select required value={box} disabled={busy||applied} onChange={e=>{setBox(e.target.value);change();}}>
        <option value="">Selecionar CTO/CEO</option>{boxes.map(asset=><option key={asset.id} value={asset.id}>{asset.code} · {asset.name}</option>)}</select></label>
      <label>Código da continuação Z<input required maxLength={80} value={code} disabled={busy||applied} onChange={e=>{setCode(e.target.value);change();}} /></label>
      {cable.measured_m != null && <label>Metragem medida do trecho A (m) · total {fmt(cable.measured_m)}<input required type="number" step=".01" min=".01" max={cable.measured_m-.01}
        value={measured} disabled={busy||applied} onChange={e=>{setMeasured(e.target.value);change();}} /></label>}
      {cable.reserve_m > 0 && <label>Reserva técnica do trecho A (m) · total {fmt(cable.reserve_m)}<input required type="number" step=".01" min="0" max={cable.reserve_m}
        value={reserve} disabled={busy||applied} onChange={e=>{setReserve(e.target.value);change();}} /></label>}
      <fieldset><legend>Fibras a abrir / derivar</legend>
        {layout.map(([tube,group])=><div className="inv-record" key={tube}>
          <small>{tube ? `Tubo ${tube}` : 'Fibras'}</small>
          <div className="sangria-fibers">{group.fibers.map(fiber=>{
            const unavailable=linked.has(fiber.id)||['reserved','maintenance'].includes(fiber.inventory_state??'');
            return <label key={fiber.id} title={unavailable?'Fibra ligada, reservada ou em manutenção':'Selecionar fibra livre'}>
              <input type="checkbox" aria-label={`Abrir FO ${fiber.strand}`} checked={cut.includes(fiber.strand)} disabled={busy||applied||unavailable}
                onChange={e=>{setCut(old=>e.target.checked?[...old,fiber.strand]:old.filter(v=>v!==fiber.strand));change();}} />
              <FiberSwatch {...fiber}/> FO {fiber.strand}{unavailable?' · protegida':''}
            </label>;
          })}</div>
        </div>)}
      </fieldset>
      <small>{cut.length} a abrir · {fibers.length-cut.length} em passagem</small>
      <div className="inv-actions"><button type="button" className="inv-secondary" disabled={busy} onClick={onCancel}>Cancelar sangria</button>
        <button type="submit" className="inv-primary" disabled={busy||applied||!cut.length||!box||fibers.length>144}>Gerar prévia da sangria</button></div>
      {error && <p className="inv-error" role="alert">{error}</p>}
      {preview && <div className="inv-record inv-stack" aria-label="Prévia da sangria">
        <strong>{cable.code} → {preview.box_code} → {preview.continuation_code}</strong>
        <p>Trecho A: {fmt(preview.length_a)} · trecho Z: {fmt(preview.length_z)} · distância da caixa à linha: {fmt(preview.offset_m)}</p>
        <p>{preview.continuous_count} FO em passagem contínua, {preview.cut_strands.length} FO abertas ({preview.cut_strands.join(', ')}) · {preview.connected_preserved} ligações preservadas</p>
        <p>Reserva A/Z: {fmt(preview.reserve_a)} / {fmt(preview.reserve_z)}{preview.measured_a != null && ` · Medição A/Z: ${fmt(preview.measured_a)} / ${fmt(preview.measured_z!)}`}</p>
        <small>O código original e as fibras do trecho A permanecem. Revise antes de confirmar; a caixa abrirá para registrar a fusão com o ramal.</small>
        <button type="button" className="inv-primary" disabled={busy||applied} onClick={event=>void run(event,true)}>Confirmar sangria</button>
      </div>}
      {applied && <p role="status">Sangria registrada. Abrindo a caixa…</p>}
    </form>
  </section>;
}
