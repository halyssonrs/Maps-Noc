import { Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { metricLabels, vendors, zabbixRequest, type Mapping, type Metric, type Vendor, type ZabbixConfig } from './monitoring';

export function ZabbixMappings({ config, onChange }: { config: ZabbixConfig; onChange: () => void }) {
  const [vendor, setVendor] = useState<Vendor>('Huawei');
  const [editing, setEditing] = useState<Mapping | 'new' | null>(null);
  const [metric, setMetric] = useState<Metric>('pon_state');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const rule = editing === 'new' ? null : editing;
  const traffic = metric === 'traffic_in' || metric === 'traffic_out';
  const state = metric === 'availability' || metric === 'pon_state';
  const rules = config.mappings.filter((rule) => rule.vendor === vendor);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    const text = (field: string) => String(input.get(field) ?? '').trim();
    setBusy(true);
    setError('');
    try {
      await zabbixRequest(`/mappings${rule ? `/${rule.id}` : ''}`, {
        method: rule ? 'PUT' : 'POST', body: JSON.stringify({
          vendor, template: text('template'), metric, item_key: text('key'), max_age_seconds: Number(text('age')),
          traffic_unit: traffic ? text('unit') : null, online_value: state ? text('up') : null,
          offline_value: state ? text('down') : null,
        }),
      });
      setEditing(null); setNotice('Mapeamento salvo.'); onChange();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha ao salvar o mapeamento.');
    } finally { setBusy(false); }
  }

  async function remove(id: number) {
    setBusy(true); setError('');
    try {
      await zabbixRequest(`/mappings/${id}`, { method: 'DELETE' });
      setConfirm(null); setNotice('Mapeamento removido.'); onChange();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Falha ao excluir o mapeamento.');
    } finally { setBusy(false); }
  }

  return <div className="inv-stack">
    <div className="inv-form">
      <label>Fabricante da OLT<select value={vendor} onChange={(event) => {
        setVendor(event.target.value as Vendor); setEditing(null); setConfirm(null); setNotice(''); setError('');
      }}>{vendors.map((item) => <option key={item}>{item}</option>)}</select></label>
      {!editing && <button type="button" className="inv-primary" onClick={() => {
        setEditing('new'); setMetric('pon_state'); setNotice(''); setError('');
      }}><Plus size={16} /> Novo mapeamento</button>}
    </div>
    {error && <p className="inv-error" role="alert">{error}</p>}
    {notice && <p className="inv-success" role="status">{notice}</p>}
    {editing && <form className="inv-form" key={rule?.id ?? 'new'} onSubmit={save}>
      <div className="inv-section-title"><h3>{rule ? 'Editar mapeamento' : 'Novo mapeamento'}</h3>
        <button className="plain-button" type="button" aria-label="Cancelar mapeamento" onClick={() => setEditing(null)}><X size={16} /></button>
      </div>
      <label>Template do Zabbix<input name="template" list="zabbix-templates" defaultValue={rule?.template} required maxLength={255} /></label>
      <datalist id="zabbix-templates">{config.templates.map((item) => <option key={item} value={item} />)}</datalist>
      <label>Métrica<select value={metric} onChange={(event) => setMetric(event.target.value as Metric)}>
        {Object.entries(metricLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Chave do item<input name="key" defaultValue={rule?.item_key} required maxLength={255}
        placeholder={metric === 'availability' ? 'icmpping' : 'pon.state[{target}]'} /></label>
      <p className="inv-muted">{metric === 'availability'
        ? 'Use a chave exata do item. Este item terá prioridade sobre a interface principal.'
        : 'Use {target} onde a chave contém o nome da interface ou o rótulo da PON.'}</p>
      <div className="inv-grid">
        <label>Validade da amostra (s)<input type="number" name="age" min={30} max={86400} required defaultValue={rule?.max_age_seconds ?? 300} /></label>
        {traffic && <label>Unidade no Zabbix<select name="unit" defaultValue={rule?.traffic_unit ?? 'bps'}>
          {['bps', 'Bps', 'Kbps', 'Mbps', 'Gbps'].map((unit) => <option key={unit}>{unit}</option>)}
        </select></label>}
        {state && <><label>Valor online<input name="up" required defaultValue={rule?.online_value ?? '1'} /></label>
          <label>Valor offline<input name="down" required defaultValue={rule?.offline_value ?? (metric === 'availability' ? '0' : '2')} /></label></>}
      </div>
      <button className="inv-primary" type="submit" disabled={busy}>Salvar mapeamento</button>
    </form>}
    {!rules.length && <p className="inv-muted">Sem mapeamentos cadastrados para {vendor}.</p>}
    {rules.map((item) => <article className="inv-record" key={item.id}>
      <div className="inv-record-title"><strong>{metricLabels[item.metric]}</strong><div>
        <button className="plain-button" type="button" aria-label={`Editar ${item.item_key}`} onClick={() => {
          setEditing(item); setMetric(item.metric); setError(''); setNotice('');
        }}><Pencil size={15} /></button>
        <button className="plain-button" type="button" aria-label={`Remover ${item.item_key}`} onClick={() => setConfirm(item.id)}><Trash2 size={15} /></button>
      </div></div>
      <p>{item.template}</p><code>{item.item_key}</code><small>Validade de {item.max_age_seconds} s</small>
      {confirm === item.id && <div className="inv-actions">
        <button className="inv-secondary" type="button" onClick={() => setConfirm(null)}>Cancelar</button>
        <button className="inv-danger" type="button" disabled={busy} onClick={() => void remove(item.id)}>Confirmar remoção</button>
      </div>}
    </article>)}
  </div>;
}
