import { demoEnabled } from './demoMode';
import { useState } from 'react';
import { FlaskConical, X } from 'lucide-react';
import type { Inventory } from './inventory';
import { sampleTime } from './monitoring';

const types = { fiber: 'Fibra', splice: 'Fusão', connector: 'Conector', balanced: 'Splitter balanceado', unbalanced: 'Splitter desbalanceado' };
type Component = { label: string; kind: keyof typeof types; length_m: number; count: number; loss: number;
  outputs: number; share_percent: number; insertion_db: number | null };
type Scenario = { tx_dbm: number; sensitivity_dbm: number; reserve_db: number; components: Component[] };
type Outcome = { distance_m: number; fiber_db: number; splice_db: number; connector_db: number; splitter_db: number;
  loss_db: number; rx_dbm: number; margin_db: number; breakdown: number[] };
type Sample = { quality: 'fresh' | 'stale' | 'unavailable'; mode: string | null;
  dbm?: number; sample_at?: number; host?: string; item_key?: string };
const make = (label: string, kind: Component['kind'], values: Partial<Component> = {}): Component =>
  ({ label, kind, length_m: 0, count: 1, loss: 0, outputs: 2, share_percent: 50, insertion_db: null, ...values });
const demo: Scenario = { tx_dbm: 3, sensitivity_dbm: -28, reserve_db: 3, components: [
  make('Alimentador fictício', 'fiber', { length_m: 3200, loss: 0.25 }),
  make('Caixa de emenda fictícia', 'splice', { count: 4, loss: 0.1 }),
  make('Splitter de derivação', 'unbalanced', { share_percent: 20, loss: 0.6 }),
  make('Splitter da CTO', 'balanced', { outputs: 8, loss: 1 }),
  make('Conectores do trajeto', 'connector', { count: 4, loss: 0.3 }),
] };
const fmt = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const base = '/api/v1/optical-sandbox';

async function load<T>(path: string, scenario?: Scenario): Promise<T> {
  const res = await fetch(base + path, {
    ...(scenario && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(scenario) }),
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Confira os parâmetros ópticos informados.');
  return data as T;
}

function Numeric({ label, value, onChange, min = 0, max, step = 'any', optional = false }: {
  label: string; value: number | null; onChange: (value: number | null) => void; min?: number; max?: number;
  step?: string; optional?: boolean;
}) {
  return <label>{label}<input type="number" step={step} min={min} max={max} required={!optional}
    value={value === null || Number.isNaN(value) ? '' : value}
    onChange={event => onChange(event.target.value === '' ? null : Number(event.target.value))} /></label>;
}

export function OpticalSandbox({ inventory, onClose }: { inventory: Inventory | null; onClose: () => void }) {
  const [scenario, setScenario] = useState<Scenario>(() => demoEnabled ? demo : { tx_dbm: NaN, sensitivity_dbm: NaN, reserve_db: NaN, components: [] });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [service, setService] = useState('');
  const [linkedService, setLinkedService] = useState('');
  const [itemKey, setItemKey] = useState('');
  const [source, setSource] = useState('onu');
  const [sample, setSample] = useState<Sample | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const customerNames = new Map(inventory?.customers.map(row => [row.id, row.code]));
  const services = inventory?.services.filter(row => row.active) ?? [];

  function update(data: Scenario) { setScenario(data); setOutcome(null); }
  function edit(index: number, fields: Partial<Component>) {
    update({ ...scenario, components: scenario.components.map((row, i) => i === index ? { ...row, ...fields } : row) });
  }
  async function run(action: () => Promise<void>) {
    setBusy(true); setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Sandbox indisponível.'); }
    finally { setBusy(false); }
  }
  function servicePath(id: string) {
    const row = services.find(candidate => String(candidate.id) === id);
    if (!row) throw new Error('Selecione um serviço ativo.');
    return `/customers/${row.customer_id}`;
  }

  return <aside className="inventory-panel" aria-label="Sandbox óptico">
    <div className="inventory-head">
      <div className="inventory-heading-icon"><FlaskConical size={20} /></div>
      <div><h2>Sandbox óptico</h2><p>Orçamento downstream OLT → ONU</p></div>
      <button type="button" className="plain-button" aria-label="Fechar sandbox" onClick={onClose}><X size={20} /></button>
    </div>
    <div className="inventory-body inv-stack">
      {error && <p className="inv-error" role="alert">{error}</p>}
      <section className="inv-form" aria-label="Origem do cenário">
        <label>Serviço do inventário<select value={service} disabled={busy} onChange={e => setService(e.target.value)}>
          <option value="">Selecione</option>{services.map(row => <option key={row.id} value={row.id}>{customerNames.get(row.customer_id)} · {row.code}</option>)}
        </select></label>
        <button className="inv-secondary" type="button" disabled={busy || !service} onClick={() => void run(async () => {
          update(await load<Scenario>(`${servicePath(service)}/scenario?service_id=${service}`));
          setLinkedService(service); setSample(null);
        })}>Copiar caminho para o sandbox</button>
        {demoEnabled && <button className="inv-secondary" type="button" disabled={busy} onClick={() => {
          update(demo); setLinkedService(''); setSample(null); setError('');
        }}>Carregar exemplo fictício</button>}
      </section>
      <form className="inv-stack" onSubmit={event => { event.preventDefault(); void run(async () => setOutcome(await load('/calculate', scenario))); }}>
        <fieldset className="correlation-fields inv-stack" disabled={busy}>
          <div className="inv-form">
            <Numeric label="Potência TX da OLT (dBm)" value={scenario.tx_dbm} min={-100} max={40} onChange={n => update({ ...scenario, tx_dbm: n ?? NaN })} />
            <Numeric label="Sensibilidade RX da ONU (dBm)" value={scenario.sensitivity_dbm} min={-100} max={40} onChange={n => update({ ...scenario, sensitivity_dbm: n ?? NaN })} />
            <Numeric label="Reserva de engenharia (dB)" value={scenario.reserve_db} max={300} onChange={n => update({ ...scenario, reserve_db: n ?? NaN })} />
          </div>
          {scenario.components.map((row, index) => {
            const splitter = row.kind === 'balanced' || row.kind === 'unbalanced';
            return <section className="inv-form" aria-label={`Componente ${index + 1}`} key={index}>
              <label>Identificação<input maxLength={180} required value={row.label} onChange={e => edit(index, { label: e.target.value })} /></label>
              <label>Tipo<select value={row.kind} onChange={e => {
                const kind = e.target.value as Component['kind'];
                edit(index, make(row.label, kind, { loss: { fiber: 0.25, splice: 0.1, connector: 0.3, balanced: 0.5, unbalanced: 0.5 }[kind] }));
              }}>{Object.entries(types).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></label>
              <div className="inv-grid">
                {row.kind === 'fiber' && <Numeric label="Comprimento (m)" max={1_000_000} value={row.length_m} onChange={n => edit(index, { length_m: n ?? NaN })} />}
                {!splitter && row.kind !== 'fiber' && <Numeric label="Quantidade" max={10000} step="1" value={row.count} onChange={n => edit(index, { count: n ?? NaN })} />}
                {row.kind === 'balanced' && <Numeric label="Número de saídas" min={2} max={256} step="1" value={row.outputs} onChange={n => edit(index, { outputs: n ?? NaN })} />}
                {row.kind === 'unbalanced' && <Numeric label="Potência na saída usada (%)" min={0.001} max={99.999} value={row.share_percent} onChange={n => edit(index, { share_percent: n ?? NaN })} />}
                <Numeric label={splitter ? 'Perda excedente (dB)' : row.kind === 'fiber' ? 'Coeficiente (dB/km)' : 'Perda unitária (dB)'}
                  value={row.loss} max={300} onChange={n => edit(index, { loss: n ?? NaN })} />
                {splitter && <Numeric label="Perda total de datasheet (dB)" value={row.insertion_db} max={300} optional onChange={n => edit(index, { insertion_db: n })} />}
              </div>
              {outcome && <small>Perda calculada · {fmt(outcome.breakdown[index])} dB</small>}
              <button type="button" className="inv-secondary" onClick={() => update({ ...scenario, components: scenario.components.filter((_, i) => i !== index) })}>Remover componente</button>
            </section>;
          })}
          <div className="inv-tabs">
            <button type="button" disabled={scenario.components.length >= 500} onClick={() => update({
              ...scenario, components: [...scenario.components, make('Novo trecho', 'fiber', { loss: 0.25 })],
            })}>Adicionar componente</button>
            <button className="inv-secondary" disabled={!scenario.components.length}>Calcular orçamento</button>
          </div>
        </fieldset>
      </form>
      {outcome && <section className="inv-record" aria-label="Resultado calculado">
        <h3>Resultado calculado</h3>
        <p>Distância óptica · {fmt(outcome.distance_m / 1000)} km</p>
        <p>Fibra · {fmt(outcome.fiber_db)} dB</p><p>Fusões · {fmt(outcome.splice_db)} dB</p>
        <p>Conectores · {fmt(outcome.connector_db)} dB</p><p>Splitters · {fmt(outcome.splitter_db)} dB</p>
        <p>Perda total · {fmt(outcome.loss_db)} dB</p>
        <p><strong>Potência estimada na ONU · {fmt(outcome.rx_dbm)} dBm</strong></p>
        <p><strong>Margem após reserva · {fmt(outcome.margin_db)} dB</strong></p>
      </section>}
      {linkedService && <form className="inv-form" aria-label="Comparação com Zabbix" onSubmit={event => {
        event.preventDefault(); setSample(null);
        void run(async () => setSample(await load<Sample>(`${servicePath(linkedService)}/measurement?` +
          new URLSearchParams({ service_id: linkedService, source, item_key: itemKey }))));
      }}>
        <h3>Leitura do Zabbix</h3>
        <p className="inv-muted">Informe o item de potência RX da ONU em dBm. A leitura é do caminho cadastrado.</p>
        <label>Origem<select disabled={busy} value={source} onChange={e => { setSource(e.target.value); setSample(null); }}>
          <option value="onu">Host da ONU</option><option value="olt">Host da OLT com correlação revisada</option>
        </select></label>
        <label>Chave do item<input disabled={busy} required maxLength={512} value={itemKey}
          placeholder={source === 'olt' ? 'onu.rx[{pon},{onu_id}]' : 'optical.rx'}
          onChange={e => { setItemKey(e.target.value); setSample(null); }} /></label>
        <button className="inv-secondary" disabled={busy}>Consultar leitura</button>
        {sample?.quality === 'unavailable' && <p role="status">Leitura indisponível, sem vínculo ou ambígua.</p>}
        {sample && sample.dbm !== undefined && <div className="inv-record">
          <strong>{sample.mode === 'demo' ? 'Leitura simulada do Zabbix' : 'Potência medida pelo Zabbix'} · {fmt(sample.dbm)} dBm</strong>
          <p>{sample.host} · {sample.item_key} · {sampleTime(sample.sample_at ?? null)}</p>
          {sample.quality === 'stale' && <p className="inv-muted">Leitura desatualizada.</p>}
          {outcome && sample.quality === 'fresh' && <p>Leitura menos estimativa · {fmt(sample.dbm - outcome.rx_dbm)} dB</p>}
        </div>}
      </form>}
    </div>
  </aside>;
}
