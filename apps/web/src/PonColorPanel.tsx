import { ponMixedColor, ponUnknownColor, type PonColorView } from './ponColors';
import './ponColors.css';

export function PonColorPanel({ view, selectedPonId, onSelectPon }: {
  view: PonColorView; selectedPonId: number | null; onSelectPon: (id:number|null)=>void;
}) {
  return <div className="pon-color-panel inv-stack" aria-label="Identificação visual por PON">
    <p>Cabos e CTOs por continuidade óptica cadastrada, não por telemetria.</p>
    <label>Destacar porta PON
      <select value={selectedPonId ?? ''} onChange={e=>onSelectPon(e.target.value ? Number(e.target.value) : null)}>
        <option value="">Todas no recorte</option>
        {view.branches.map(branch=><option key={branch.id} value={branch.id}>
          {branch.olt} · {branch.label} (#{branch.id})
        </option>)}
      </select>
    </label>
    <div className="pon-color-states">
      <span><i style={{background:ponMixedColor}}/> Compartilhado <b>{view.counts.mixed}</b></span>
      <span><i style={{background:ponUnknownColor}}/> Não comprovado <b>{view.counts.unknown}</b></span>
    </div>
    <p>{view.counts.single} elemento(s) com PON única. Cinza ou tracejado não indica falha.</p>
    {!view.data.features.length && <p role="status">Nenhum cabo ou CTO no recorte desta visualização.</p>}
    {view.branches.length>0 && <details open={selectedPonId!==null || undefined}>
      <summary>Legenda de cores ({view.branches.length})</summary>
      <ul>{view.branches.filter(branch=>selectedPonId===null || branch.id===selectedPonId).map(branch=>
        <li key={branch.id}>
          <i style={{background:branch.color}}/>
          <span><b>{branch.olt} · {branch.label} (#{branch.id})</b><small>{branch.cables} cabo(s), {branch.ctos} CTO(s) documentados</small></span>
        </li>)}</ul>
    </details>}
    <small>Trechos compartilhados continuam neutros ao selecionar uma porta. Cores próximas podem ocorrer em redes grandes; use o seletor para distinguir. Amplie ou desative o agrupamento para inspecionar CTOs individuais.</small>
  </div>;
}
