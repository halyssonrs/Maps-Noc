import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Inventory } from './inventory';
import './bidirOptics.css';

type Technology = 'GPON' | 'XGS-PON';
type Direction = 'downstream' | 'upstream';
const bands = { GPON: { downstream: 1490, upstream: 1310 }, 'XGS-PON': { downstream: 1577, upstream: 1270 } };
const base = '/api/v1/optical-sandbox/bidirectional';
type Endpoint = { port_id: number; asset_id: number; code: string; label: string };
type Component = {
  edge_id: number; label: string; kind: string; meters: number | null; distance_source: string | null;
  coefficient_db_km: number | null; loss_db: number | null; source: string; start: Endpoint; end: Endpoint;
  input_dbm?: number | null; output_dbm?: number | null; accumulated_loss_db?: number | null;
};
type Measurement = {
  id: number; field_rx_dbm: number; field_tx_dbm: number | null; estimated_rx_dbm: number | null;
  method: 'pon_meter' | 'equipment_rx'; measured_at: string; recorded_at: string;
  recorded_difference_db: number | null; current_difference_db: number | null; observed_loss_db: number | null;
};
type Budget = {
  onu_port_id: number; technology: Technology; direction: Direction; wavelength_nm: number;
  scenario_tx_dbm: number | null; min_rx_dbm: number | null; max_rx_dbm: number | null;
  reserve_db: number; connector_references: boolean; splitter_reciprocity: boolean;
  losses: { edge_id: number; loss_db: number }[];
};
type Result = {
  status: 'unknown' | 'incomplete' | 'estimated'; reason: string | null;
  path_hash: string | null; budget_token?: string; technology: Technology; direction: Direction; wavelength_nm: number;
  components: Component[]; transmitter: Endpoint | null; receiver: Endpoint | null;
  distance_m?: number | null; tx_dbm?: number | null; tx_source?: 'campo' | 'cenario' | 'cadastro' | null; loss_db?: number | null;
  rx_dbm?: number | null; margin_db?: number | null; overload_margin_db?: number | null;
  sensitivity_dbm?: number | null; max_rx_dbm?: number | null; measurements: Measurement[];
};

const fieldTime = () => {
  const now = new Date();
  return new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,16);
};
const fmt = (v: number | null | undefined, unit: string) => v == null || !Number.isFinite(v) ?
  'Não informado' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} ${unit}`;
const kindNames: Record<string,string> = { fiber:'Fibra', patch:'Conexão', split:'Splitter', splice:'Fusão', connector:'Conector / adaptador', sangria:'Sangria sem corte' };
const sources: Record<string,string> = {
  cadastro:'Cadastro da porta', cenario:'Informado no cenário', campo:'Leitura de campo',
  catalogo_lambda:'Catálogo para este λ', passagem_intacta:'Continuidade documentada',
  referencia_passiva_opcional:'Referência escolhida', perda_informada_para_sentido_e_lambda:'Valor informado para este sentido e λ',
  perfil_saida_sem_curva_espectral:'Saída do perfil; hipótese sem curva espectral',
  modelo_divisao_ideal_mais_excesso:'Divisão ideal + excesso; hipótese sem curva espectral',
  splitter_sem_perfil_da_saida:'Sem perfil válido da saída', splitter_sem_perda_especifica:'Informe a perda desta saída ou habilite a hipótese do perfil',
  splitter_sem_excesso_ou_divisao:'Sem perda de inserção ou excesso válido no perfil',
  sem_atenuacao_no_lambda:'Falta atenuação no catálogo para este λ',
  sem_perda_do_componente:'Sem perda cadastrada para este componente',
};
const optional = (s: string) => s.trim() ? Number(s) : null;
const endpoint = (port: Endpoint | null) => port ? `${port.code} · ${port.label}` : '—';

async function call<T>(path: string,payload: unknown,signal: AbortSignal): Promise<T> {
  const response = await fetch(base+path,{method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal});
  const report = await response.json();
  if (!response.ok) throw new Error(typeof report.detail === 'string' ? report.detail : 'Confira os valores e o formato dos campos.');
  return report as T;
}

export function BidirectionalOptics({ data }: { data: Inventory }) {
  const [search,setSearch] = useState('');
  const [onu,setOnu] = useState('');
  const [technology,setTech] = useState<Technology>('GPON');
  const [direction,setDirection] = useState<Direction>('downstream');
  const [tx,setTx] = useState('');
  const [min,setMin] = useState('');
  const [max,setMax] = useState('');
  const [reserve,setReserve] = useState('0');
  const [connectors,setConnectors] = useState(false);
  const [reciprocal,setReciprocal] = useState(false);
  const [losses,setLosses] = useState<Record<number,string>>({});
  const [dirty,setDirty] = useState(false);
  const [result,setResult] = useState<Result|null>(null);
  const [budget,setBudget] = useState<Budget|null>(null);
  const [method,setMethod] = useState<Measurement['method']>('pon_meter');
  const [clock,setClock] = useState('');
  const [fieldRx,setFieldRx] = useState('');
  const [fieldTx,setFieldTx] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const inflight = useRef<AbortController|null>(null);
  const retry = useRef<{ body: string; key: string }|null>(null);
  const wavelength = bands[technology][direction];
  useEffect(() => () => inflight.current?.abort(), []);
  const candidates = useMemo(() => {
    const assets = new Map(data.assets.filter(asset => asset.kind === 'ont').map(row => [row.id,row]));
    return data.ports.flatMap(port => {
      const asset = assets.get(port.asset_id);
      return asset && port.kind === 'optical' && port.direction === 'in' ?
        [{ id: port.id, label: `${asset.code} · ${port.label}` }] : [];
    }).sort((a,b) => a.label.localeCompare(b.label,'pt-BR',{numeric:true}));
  },[data]);
  const filtered = candidates.filter(x => String(x.id) === onu || x.label.toLowerCase().includes(search.trim().toLowerCase()));
  const options = filtered.slice(0,300);
  const selected = candidates.find(x => String(x.id) === onu);
  if (selected && !options.some(x => String(x.id) === onu)) options.unshift(selected);
  function reset() {
    setResult(null); setBudget(null); setLosses({}); setTx(''); setMin(''); setMax(''); setReserve('0');
    setDirty(false); setError(''); setNotice(''); setFieldRx(''); setFieldTx(''); setClock('');
    setConnectors(false); setReciprocal(false); retry.current = null;
  }
  function changed() { setDirty(true); setNotice(''); setError(''); }
  function begin() {
    if (inflight.current) return null;
    const controller = new AbortController();
    inflight.current = controller;
    setBusy(true); setError(''); setNotice('');
    return controller;
  }
  function end(controller: AbortController) {
    if (inflight.current === controller) inflight.current = null;
    if (!controller.signal.aborted) setBusy(false);
  }
  async function calculate(event: FormEvent) {
    event.preventDefault();
    const controller = begin();
    if (!controller) return;
    const payload: Budget = { onu_port_id: Number(onu), technology, direction, wavelength_nm:wavelength,
      scenario_tx_dbm:optional(tx),min_rx_dbm:optional(min),max_rx_dbm:optional(max),
      reserve_db:Number(reserve),connector_references:connectors,splitter_reciprocity:reciprocal,
      losses: Object.entries(losses).filter(([,value])=>value.trim()).map(([edge_id,value])=>({edge_id:Number(edge_id),loss_db:Number(value)})),
    };
    try {
      const value = await call<Result>('/calculate',payload,controller.signal);
      setResult(value); setBudget(payload); setDirty(false);
      retry.current = null;
    } catch (e) {
      if (!controller.signal.aborted) { setError(e instanceof Error ? e.message : 'Não foi possível calcular.'); setDirty(true); }
    } finally { end(controller); }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!result?.budget_token || !budget || dirty || !clock || !fieldRx.trim()) return;
    const controller = begin();
    if (!controller) return;
    try {
      const data = { budget, budget_token:result.budget_token, measured_at:new Date(clock).toISOString(),
        field_rx_dbm:Number(fieldRx),field_tx_dbm:optional(fieldTx),method };
      const body = JSON.stringify(data);
      if (retry.current?.body !== body) retry.current = {body,key:crypto.randomUUID()};
      const saved = await call<{ id:number; measurements:Measurement[] }>('/measurements',{...data, request_key:retry.current.key},controller.signal);
      setResult({ ...result, measurements:saved.measurements });
      setNotice(`Medição de campo #${saved.id} registrada.`);
      setFieldRx(''); setFieldTx(''); setClock(''); retry.current = null;
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Não foi possível registrar a medição.'); }
    finally { end(controller); }
  }

  return <section className="inv-stack bidir-optics" aria-label="Orçamento óptico bidirecional">
    <h3>Orçamento óptico bidirecional</h3>
    <p>Calcule um caminho físico por ONU, sem comandar equipamentos. No upstream, considera apenas a transmissão desta ONU.</p>
    <form className="inv-form inv-stack" onSubmit={calculate}>
      <fieldset disabled={busy}>
        <div className="inv-grid bidir-fields">
          <label>Buscar ONU pelo código <input type="search" value={search} onChange={e=>setSearch(e.target.value)} /></label>
          <label>Entrada óptica da ONU <select value={onu} onChange={e=>{setOnu(e.target.value);reset();}} required>
            <option value="">Selecione</option>{options.map(x=><option value={x.id} key={x.id}>{x.label}</option>)}
          </select></label>
          {filtered.length>300 && <small>Digite o código para buscar outras ONUs.</small>}
          <label>Tecnologia <select aria-label="Tecnologia" value={technology} onChange={e=>{setTech(e.target.value as Technology);reset();}}>
            <option>GPON</option><option>XGS-PON</option>
          </select></label>
          <label>Sentido <select aria-label="Sentido" value={direction} onChange={e=>{setDirection(e.target.value as Direction);reset();}}>
            <option value="downstream">OLT → ONU (downstream)</option><option value="upstream">ONU → OLT (upstream)</option>
          </select></label>
          <p><strong>{wavelength} nm nominal</strong>{technology==='XGS-PON' ? ' · conjunto básico' : ''}</p>
          <label>TX do cenário (dBm; opcional) <input type="number" value={tx} step="any" min="-100" max="40" onChange={e=>{setTx(e.target.value);changed();}} /></label>
          <label>Sensibilidade RX (dBm; opcional) <input type="number" value={min} step="any" min="-100" max="40" onChange={e=>{setMin(e.target.value);changed();}} /></label>
          <label>Limite RX por sobrecarga (dBm; opcional) <input type="number" value={max} step="any" min="-100" max="40" onChange={e=>{setMax(e.target.value);changed();}} /></label>
          <label>Reserva (dB) <input type="number" value={reserve} step="any" min="0" max="30" onChange={e=>{setReserve(e.target.value);changed();}} required /></label>
        </div>
        <small>TX e sensibilidade em branco usam os valores cadastrados na porta certa, se disponíveis. A classe do módulo não define potência nem sensibilidade.</small>
        <label className="bidir-check"><input type="checkbox" checked={connectors} onChange={e=>{setConnectors(e.target.checked);changed();}}/>
          Usar referências de perda em fusões (0,10 dB) e conexões (0,30 dB).</label>
        <label className="bidir-check"><input type="checkbox" checked={reciprocal} onChange={e=>{setReciprocal(e.target.checked);changed();}}/>
          Assumir que o perfil do splitter se aplica a {wavelength} nm no sentido escolhido e é recíproco entre a saída e a porta comum.</label>
        {result?.components.length ? <details open={result.status==='incomplete' || undefined}>
          <summary>Perdas por componente no sentido escolhido ({result.components.length})</summary>
          <ol className="inv-stack bidir-steps">{result.components.map(row=><li key={row.edge_id}>
            <strong>{kindNames[row.kind] || row.kind} · {row.label}</strong>
            <span>{endpoint(row.start)} → {endpoint(row.end)}</span>
            <span>{fmt(row.loss_db,'dB')} · {sources[row.source] ?? row.source}</span>
            {(row.input_dbm != null || row.output_dbm != null) && <span>
              Potência estimada: {fmt(row.input_dbm,'dBm')} → {fmt(row.output_dbm,'dBm')}
            </span>}
            {row.accumulated_loss_db != null && <span>Perda acumulada até aqui: {fmt(row.accumulated_loss_db,'dB')}</span>}
            {row.meters!==null && <span>{fmt(row.meters,'m')} (inclui reserva de cabo; {row.distance_source==='tracado_no_mapa' ? 'traçado' : 'comprimento cadastrado'})
              {row.coefficient_db_km!==null && ` · ${fmt(row.coefficient_db_km,'dB/km')}`}</span>}
            {row.kind!=='sangria' && <label>Perda informada (dB) neste sentido e λ
              <input type="number" step="any" min="0" max="300" value={losses[row.edge_id]??''}
                onChange={e=>{setLosses(values=>({...values,[row.edge_id]:e.target.value}));changed();}} />
            </label>}
          </li>)}</ol>
        </details>:null}
        <button type="submit" className="inv-primary" disabled={busy||!onu||!selected}>Calcular orçamento</button>
      </fieldset>
    </form>
    {busy && <p role="status">Processando consulta local…</p>}
    {error && <p className="inv-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {result && <section className="inv-record inv-stack" aria-label="Resultado do orçamento">
      {dirty && <p role="status">Parâmetros alterados. Recalcule antes de usar o resultado ou registrar medição.</p>}
      <h4>{result.technology} · {result.wavelength_nm} nm · {result.direction==='upstream'?'ONU → OLT':'OLT → ONU'}</h4>
      {result.reason && <p>{result.reason}</p>}
      {result.transmitter && <dl className="bidir-metrics">
        <div><dt>TX · {endpoint(result.transmitter)}</dt><dd>{fmt(result.tx_dbm,'dBm')}{result.tx_source && ` · ${sources[result.tx_source]}`}</dd></div>
        <div><dt>RX estimado · {endpoint(result.receiver)}</dt><dd>{fmt(result.rx_dbm,'dBm')}</dd></div>
        <div><dt>Perda total</dt><dd>{fmt(result.loss_db,'dB')}</dd></div>
        <div><dt>Distância</dt><dd>{fmt(result.distance_m,'m')}</dd></div>
        <div><dt>Margem após reserva</dt><dd>{fmt(result.margin_db,'dB')} · mínimo {fmt(result.sensitivity_dbm,'dBm')}</dd></div>
        <div><dt>Margem até sobrecarga</dt><dd>{fmt(result.overload_margin_db,'dB')} · máximo {fmt(result.max_rx_dbm,'dBm')}</dd></div>
      </dl>}
      {result.path_hash && <>
        <form className="inv-form inv-stack" onSubmit={save}>
          <fieldset disabled={busy||dirty}>
            <legend>Medição de campo · {endpoint(result.receiver)}</legend>
            <p>Confirme o mesmo receptor, ONU, sentido e λ. No upstream, use a potência de rajada desta ONU, não leitura agregada da PON.</p>
            <div className="inv-grid bidir-fields">
              <label>RX medido (dBm) <input type="number" value={fieldRx} min="-100" max="40" step="any" required onChange={e=>setFieldRx(e.target.value)} /></label>
              <label>TX medido na outra ponta (dBm; opcional) <input type="number" value={fieldTx} min="-100" max="40" step="any" onChange={e=>setFieldTx(e.target.value)} /></label>
              <label>Data e hora local da leitura <input type="datetime-local" value={clock} required onChange={e=>setClock(e.target.value)} /></label>
              <label>Método <select value={method} onChange={e=>setMethod(e.target.value as Measurement['method'])}>
                <option value="pon_meter">Medidor PON</option><option value="equipment_rx">Leitura no receptor</option>
              </select></label>
            </div>
            <div className="bidir-actions">
              <button className="inv-secondary" type="button" onClick={()=>setClock(fieldTime())}>Usar agora (se mediu agora)</button>
              <button className="inv-primary" type="submit" disabled={busy||dirty}>Registrar medição</button>
            </div>
          </fieldset>
        </form>
        <h4>Medições deste caminho e sentido</h4>
        {!result.measurements.length ? <p>Nenhuma leitura registrada para este par de portas, sentido e λ.</p> :
          <ul className="inv-stack bidir-measurements">{result.measurements.map(row=><li key={row.id}>
            <strong>#{row.id} · {new Date(row.measured_at).toLocaleString('pt-BR')} · RX {fmt(row.field_rx_dbm,'dBm')}</strong>
            <span>{row.method==='pon_meter'?'Medidor PON':'Leitura no receptor'} · perda TX−RX medida: {fmt(row.observed_loss_db,'dB')}</span>
            <span>Estimativa no registro: {fmt(row.estimated_rx_dbm,'dBm')} · diferença no registro: {fmt(row.recorded_difference_db,'dB')}</span>
            <span>Medido menos cenário atual: {fmt(row.current_difference_db,'dB')}</span>
          </li>)}</ul>}
      </>}
      <small>Estimativa não confirma conformidade, alcance ou disponibilidade. Margem negativa indica que o valor estimado ultrapassa o limite informado.</small>
    </section>}
  </section>;
}
