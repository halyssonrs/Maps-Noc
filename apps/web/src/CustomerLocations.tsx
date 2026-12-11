import { useState } from 'react';

const base = '/api/v1/inventory/customer-locations';
type Format = 'csv' | 'json';
type Source = 'radius' | 'erp' | 'field' | 'other';
type Row = { row: number; action: 'blocked' | 'update' | 'unchanged'; issues: string[];
  customer_code?: string; before?: number[]; after?: number[] };
type Plan = { rows: Row[]; preview_token: string | null };

export function CustomerLocations({ onSaved }: { onSaved: () => void }) {
  const [format, setFormat] = useState<Format>('csv');
  const [source, setSource] = useState<Source>('radius');
  const [content, setContent] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  function reset() { setPlan(null); setConfirmed(false); setError(''); setNotice(''); }
  async function submit(apply: boolean) {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(base + (apply ? '/apply' : '/preview'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format, source, content, ...(apply ? { confirmed, preview_token: plan?.preview_token } : {}) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Dados inválidos ou API indisponível.');
      if (apply) {
        setPlan(null); setConfirmed(false); setContent('');
        setNotice(`${data.updated} localização(ões) atualizada(s); ${data.unchanged} sem mudança.`);
        onSaved();
      } else {
        setPlan(data); setConfirmed(false);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível consultar a API.');
      setPlan(null); setConfirmed(false);
    } finally { setBusy(false); }
  }
  return <section className="inv-stack" aria-label="Importar coordenadas de clientes">
    <h3>Localizações dos clientes</h3>
    <p className="inv-muted">Importe coordenadas de uma exportação autorizada do RADIUS, ERP ou levantamento. O login PPPoE deve corresponder exatamente a um serviço ativo já cadastrado. Nenhum cliente, ONU ou vínculo óptico será criado.</p>
    <p className="inv-muted">Até 250 registros por lote. Use username, longitude, latitude e, opcionalmente, customer_code. Coordenadas WGS84 em graus decimais, longitude antes de latitude, sem converter endereços automaticamente.</p>
    <form className="inv-form" onSubmit={event => { event.preventDefault(); void submit(false); }}>
      <fieldset disabled={busy} className="inv-stack">
        <label>Origem das coordenadas<select value={source} onChange={event => { reset(); setSource(event.target.value as Source); }}>
          <option value="radius">Exportação RADIUS</option><option value="erp">ERP / CRM</option>
          <option value="field">Levantamento de campo</option><option value="other">Outra fonte autorizada</option>
        </select></label>
        <label>Formato<select value={format} onChange={event => { reset(); setFormat(event.target.value as Format); }}>
          <option value="csv">CSV</option><option value="json">JSON</option>
        </select></label>
        <label>Arquivo de coordenadas<input type="file" accept=".csv,.json" onChange={async event => {
          const file = event.target.files?.[0];
          if (!file) return;
          reset();
          if (file.size > 2_500_000) { setContent(''); setError('Escolha um arquivo de até 2,5 MB.'); return; }
          setFormat(/\.json$/i.test(file.name) ? 'json' : 'csv');
          try { setContent(await file.text()); } catch { setContent(''); setError('Não foi possível ler o arquivo.'); }
        }} /></label>
        <label>Conteúdo das coordenadas<textarea required rows={6} maxLength={2_500_000} value={content}
          placeholder={format === 'csv' ? 'username,longitude,latitude' : '[{"username":"…","longitude":-38.1,"latitude":-4.5}]'}
          onChange={event => { reset(); setContent(event.target.value); }} /></label>
        <button className="inv-secondary">Validar coordenadas</button>
      </fieldset>
    </form>
    {error && <p role="alert" className="inv-error">{error}</p>}
    {notice && <p role="status" className="inv-success">{notice}</p>}
    {plan && <section className="inv-stack" aria-label="Prévia de coordenadas">
      <p>{plan.rows.filter(row => row.action === 'update').length} para atualizar · {plan.rows.filter(row => row.action === 'unchanged').length} iguais · {plan.rows.filter(row => row.issues.length).length} bloqueados</p>
      {plan.rows.map(row => <article key={row.row} className="inv-record">
        <strong>Linha {row.row}{row.customer_code && ` · ${row.customer_code}`}</strong>
        {row.before && <p>Atual: {row.before.join(', ')} → Novo: {row.after?.join(', ')}</p>}
        {row.issues.map(issue => <p key={issue} className="inv-error">{issue}</p>)}
      </article>)}
      {!plan.preview_token && <p className="inv-muted">Corrija o lote inteiro antes de aplicar.</p>}
      {!!plan.preview_token && <label><input type="checkbox" checked={confirmed} disabled={busy}
        onChange={event => setConfirmed(event.target.checked)} /> Conferi a origem e as posições; atualizar apenas as coordenadas.</label>}
      <button type="button" className="inv-secondary" disabled={busy || !confirmed || !plan.preview_token}
        onClick={() => void submit(true)}>Aplicar coordenadas</button>
    </section>}
  </section>;
}
