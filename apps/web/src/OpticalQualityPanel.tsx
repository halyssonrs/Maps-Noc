import { useEffect, useState } from 'react';
import { qualityColors, qualityLabels, type Quality, type QualityCollection, type QualityReport } from './opticalQuality';
import './opticalQuality.css';

export function useOpticalQuality(enabled: boolean) {
  const [report,setReport] = useState<QualityReport|null>(null);
  const [state,setState] = useState<'loading'|'ok'|'error'>('loading');
  const [now,setNow] = useState(Date.now()/1000);
  useEffect(() => {
    setReport(null); setState('loading');
    if (!enabled) return;
    const abort = new AbortController();
    let timer: number | undefined;
    const load = async () => {
      try {
        const response=await fetch('/api/v1/monitoring/preventive/optical-quality',{signal:abort.signal,credentials:'same-origin',cache:'no-store'});
        if (!response.ok) throw new Error('API');
        const result: QualityReport=await response.json();
        if (!abort.signal.aborted) { setReport(result); setState('ok'); setNow(Date.now()/1000); }
      } catch {
        if (!abort.signal.aborted) { setReport(null); setState('error'); }
      } finally {
        if (!abort.signal.aborted) timer=window.setTimeout(load,15000);
      }
    };
    void load();
    const tick=()=>setNow(Date.now()/1000);
    document.addEventListener('visibilitychange',tick);
    return ()=>{abort.abort(); window.clearTimeout(timer); document.removeEventListener('visibilitychange',tick);};
  },[enabled]);
  // Repaint only at a real expiration or refresh, not every second for a large GIS.
  useEffect(() => {
    if (!enabled || !report?.fresh) return;
    let next=report.expires_at>now?report.expires_at:Infinity;
    for (const row of report.ctos) if (row.expires_at!=null && row.expires_at>now) next=Math.min(next,row.expires_at);
    if (!Number.isFinite(next)) return;
    const timer=window.setTimeout(()=>setNow(Date.now()/1000),Math.max(0,(next-Date.now()/1000)*1000)+20);
    return ()=>window.clearTimeout(timer);
  },[enabled,report,now]);
  return {report:enabled?report:null,state,now};
}
const fmt=(n:number|null)=>n===null?'—':n.toLocaleString('pt-BR',{maximumFractionDigits:2});
export function OpticalQualityPanel({data,status,report,now,onLocate}: {
  data:QualityCollection|null; status:'loading'|'ok'|'error'; report:QualityReport|null; now:number;
  onLocate:(coordinate:[number,number])=>void;
}) {
  const counts:Record<Quality,number>={healthy:0,warning:0,critical:0,unknown:0};
  for (const f of data?.features??[]) counts[f.properties.quality]++;
  const priority:Record<Quality,number>={critical:0,warning:1,unknown:2,healthy:3};
  const listed=(data?.features??[]).slice().sort((a,b)=>priority[a.properties.quality]-priority[b.properties.quality]||a.properties.code.localeCompare(b.properties.code));
  return <div className="optical-quality-panel inv-stack" aria-label="Qualidade óptica das CTOs">
    <small>RX medido nas ONUs vinculadas à CTO (todas as PONs da caixa). Não mede diretamente na caixa. Atualiza a cada 15 s.</small>
    {status==='loading'?<p>Consultando telemetria…</p>:status==='error'?<p role="alert">Qualidade indisponível; atualize a API. Sem avaliação.</p>:
      (!report?.fresh||report.expires_at<=now)?<p role="status">Sem telemetria real recente. CTOs em cinza.</p>:null}
    <div className="optical-quality-legend">{(Object.keys(counts) as Quality[]).map(q=>
      <span key={q}><i style={{background:qualityColors[q]}}/>{qualityLabels[q]} <b>{counts[q]}</b></span>)}</div>
    <small>Vermelho: RX abaixo do mínimo cadastrado. Amarelo: margem menor que 3 dB ou cobertura parcial. Verde: todas as ONUs correlacionadas avaliadas com margem ≥ 3 dB. Cinza: sem avaliação válida.</small>
    {report?.truncated&&<p>Consulta limitada a 10.000 CTOs; demais sem avaliação.</p>}
    {listed.length>0&&<details><summary>Inspecionar CTOs ({listed.length})</summary>
      <ul>{listed.slice(0,50).map(f=><li key={f.properties.cto_id}>
        <button className="inv-secondary" type="button" onClick={()=>onLocate(f.geometry.coordinates as [number,number])}>
          <i style={{background:qualityColors[f.properties.quality]}}/> {f.properties.code}</button>
        <small>{f.properties.row ? `RX mínimo ${fmt(f.properties.row.worst_rx)} dBm · margem ${fmt(f.properties.row.worst_margin)} dB · avaliadas ${f.properties.row.assessed}/${f.properties.row.registered} · medidas ${f.properties.row.measured}`:'Sem leitura atual válida'}</small>
      </li>)}</ul>{listed.length>50&&<small>Mostrando 50 CTOs; use o recorte do mapa para reduzir a lista.</small>}</details>}
    <small>Limite e margem são critérios de triagem, não garantia de serviço. Potência calculada, dados de demonstração e coordenadas de clientes não são usados.</small>
  </div>;
}
