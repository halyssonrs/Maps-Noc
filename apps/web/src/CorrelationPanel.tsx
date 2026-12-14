import { OnuReportImport } from './OnuReportImport';
import { CustomerLocations } from './CustomerLocations';
import { demoEnabled } from './demoMode';
import { GitMerge, MapPin, X } from 'lucide-react';
import { useEffect, useState, type ChangeEvent } from 'react';
import type { Coordinate } from './data';

const base = '/api/v1/correlation';
const fields = [
  ['customer_code', 'Código do cliente'], ['username', 'Login PPPoE'], ['onu_serial', 'Serial da ONU'],
  ['olt_code', 'Código da OLT'], ['slot', 'Slot'], ['pon', 'Rótulo da porta PON'], ['onu_id', 'ONU ID'],
  ['cto_code', 'Código da CTO'], ['longitude', 'Longitude do cliente'], ['latitude', 'Latitude do cliente'],
  ['zabbix_host_id', 'ID do host Zabbix'], ['evidence', 'Referência da evidência'],
] as const;
type Form = Record<(typeof fields)[number][0], string>;
type InputRow = Record<string, unknown>;
type Issue = { kind: 'duplicate' | 'inconsistent' | 'unmatched' | 'invalid'; detail: string };
type RowResult = { row: number; issues: Issue[] };
type Entry = {
  service_code: string; username: string; customer_code: string; customer_name: string;
  onu_code: string; onu_serial: string | null; olt_code: string | null; slot: number | null; pon: string | null;
  onu_id: number | null; cto_code: string | null; point: Coordinate; zabbix_host_id: string | null;
  zabbix_name: string | null; zabbix_asset_id: number | null; olt_id: number | null;
  evidence: string | null; reviewed_at: string | null; issues: string[];
};
type Page = { rows: Entry[]; has_more: boolean };
type Accounting = { sessions: { nas: string | null; state: 'active' | 'closed' | 'stale'; last_seen: string }[] };
type Review = { rows: InputRow[]; results: RowResult[] };
const states = { active: 'Ativa', closed: 'Encerrada', stale: 'Atualização atrasada' };
const kinds = { duplicate: 'Duplicado', inconsistent: 'Inconsistente', unmatched: 'Sem correspondência', invalid: 'Inválido' };
const example = [{
  customer_code: 'CLI-DEMO-01', username: 'demo01@example.test', onu_serial: 'ONU-DEMO0001',
  olt_code: 'OLT-HW-01', slot: 1, pon: '0/1/0', onu_id: 0, cto_code: 'CTO-DEMO-01',
  point: [-46.598, -23.548], zabbix_host_id: 'demo:1', evidence: 'Ficha técnica de demonstração',
}];

async function request(path: string, body?: object, signal?: AbortSignal) {
  const response = await fetch(base + path, {
    ...body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw result.detail;
  return result;
}

function message(error: unknown) {
  return typeof error === 'string' ? error : 'Falha na consulta. Verifique a API e tente novamente.';
}

const empty = Object.fromEntries(fields.map(([key]) => [key, ''])) as Form;

export function CorrelationPanel({ onClose, onLocate, onLocationsSaved }: { onClose: () => void; onLocate: (point: Coordinate) => void; onLocationsSaved: () => void }) {
  const [view, setView] = useState<'list' | 'manual' | 'import' | 'locations' | 'onu-import'>('list');
  const [form, setForm] = useState<Form>(empty);
  const [filter, setFilter] = useState('');
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Page | null>(null);
  const [raw, setRaw] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [accounting, setAccounting] = useState<{ username: string; message: string } | null>(null);

  useEffect(() => {
    if (view !== 'list') return;
    const controller = new AbortController();
    setPage(null);
    request('?' + new URLSearchParams({ q: filter, offset: String(offset) }), undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(failure => { if (!controller.signal.aborted) setError(message(failure)); });
    return () => controller.abort();
  }, [view, filter, offset]);

  function switchView(next: typeof view) {
    setReview(null);
    setError('');
    setView(next);
  }

  function edit(entry: Entry) {
    const values = { ...entry, longitude: entry.point[0], latitude: entry.point[1] };
    setForm(Object.fromEntries(fields.map(([key]) => [key, String(values[key] ?? '')])) as Form);
    switchView('manual');
  }

  async function preview() {
    setError('');
    setNotice('');
    setReview(null);
    setBusy(true);
    try {
      const { longitude, latitude, slot, onu_id, ...rest } = form;
      const rows = view === 'manual'
        ? [{ ...rest, slot: Number(slot), onu_id: Number(onu_id), point: [Number(longitude), Number(latitude)] }]
        : JSON.parse(raw);
      if (!Array.isArray(rows) || !rows.length || rows.length > 250 ||
          rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
        throw 'Use uma lista JSON com 1 a 250 objetos.';
      }
      const { results } = await request('/preview', { rows });
      setReview({ rows, results });
    } catch (failure) {
      setError(failure instanceof SyntaxError ? 'O arquivo deve conter JSON válido.' : message(failure));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!review) return;
    setError('');
    setBusy(true);
    try {
      const { saved } = await request('/apply', { confirmed: true, rows: review.rows });
      setNotice(saved === 1 ? 'Vínculo gravado.' : `${saved} vínculos gravados.`);
      setOffset(0);
      switchView('list');
    } catch (failure) {
      if (Array.isArray(failure) && failure.every(row => Array.isArray(row.issues))) {
        setReview({ ...review, results: failure });
        setError('Os dados mudaram desde a revisão. Confira o resultado atualizado.');
      } else {
        setError(message(failure));
      }
    } finally {
      setBusy(false);
    }
  }

  async function checkAccounting(username: string) {
    setBusy(true);
    setAccounting({ username, message: 'Consultando Accounting…' });
    try {
      const result: Accounting = await request('/accounting', { username });
      const row = result.sessions[0];
      const observation = row
        ? `${states[row.state]} · ${row.nas ?? 'NAS indisponível'} · ${new Date(row.last_seen).toLocaleString('pt-BR')}`
        : 'Nenhum registro encontrado para este login no Accounting.';
      setAccounting({ username, message: observation });
    } catch {
      setAccounting({ username, message: 'Fonte de Accounting indisponível.' });
    } finally {
      setBusy(false);
    }
  }

  async function loadFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setReview(null);
    setError('');
    if (file.size > 2_500_000) {
      setError('Escolha um arquivo JSON de até 2,5 MB.');
      return;
    }
    setRaw((await file.text()).replace(/^\uFEFF/, ''));
  }

  return <aside className="inventory-panel" aria-label="Correlação FTTH">
    <div className="inventory-head">
      <div className="inventory-heading-icon"><GitMerge size={20} /></div>
      <div><h2>Correlação FTTH</h2><p>Inventário, Zabbix e RADIUS</p></div>
      <button type="button" className="plain-button" aria-label="Fechar correlação" onClick={onClose}><X size={20} /></button>
    </div>
    <nav className="inv-tabs" aria-label="Seções da correlação">
      <button aria-pressed={view === 'list'} disabled={busy} onClick={() => switchView('list')}>Vínculos</button>
      <button aria-pressed={view === 'manual'} disabled={busy} onClick={() => { setForm(empty); switchView('manual'); }}>Associação manual</button>
      <button aria-pressed={view === 'import'} disabled={busy} onClick={() => switchView('import')}>Importar</button>
      <button aria-pressed={view === 'onu-import'} disabled={busy} onClick={() => switchView('onu-import')}>Importar ONUs</button>
      <button aria-pressed={view === 'locations'} disabled={busy} onClick={() => switchView('locations')}>Coordenadas</button>
    </nav>
    <div className="inventory-body inv-stack">
      {error && <p className="inv-error" role="alert">{error}</p>}
      {notice && <p className="inv-success" role="status">{notice}</p>}
      {view === 'onu-import' && <OnuReportImport onSaved={onLocationsSaved} />}
      {view === 'locations' && <CustomerLocations onSaved={onLocationsSaved} />}
      {view === 'list' && <>
        <div className="inv-form"><label>Cliente, login ou serial<input maxLength={253} value={filter}
          onChange={event => { setError(''); setOffset(0); setFilter(event.target.value); }} /></label></div>
        {!page && !error && <p role="status">Consultando serviços…</p>}
        {page?.rows.length === 0 && <p>Nenhum serviço encontrado.</p>}
        {page?.rows.map(entry => <article className="inv-record" key={entry.service_code}>
          <div className="inv-record-title"><strong>{entry.customer_name}</strong><span>{entry.reviewed_at ? 'Revisado' : 'Sem correlação'}</span></div>
          <p>{entry.customer_code} · {entry.username}</p>
          <p>{entry.onu_code}{entry.onu_serial && ` · ${entry.onu_serial}`}</p>
          {entry.reviewed_at && <>
            <p>{entry.olt_code} · Slot {entry.slot} · PON {entry.pon} · ONU ID {entry.onu_id}</p>
            <p>CTO {entry.cto_code} · Zabbix {entry.zabbix_name ?? entry.zabbix_host_id}</p>
            {!entry.zabbix_name && <p className="inv-error">Host ausente na última coleta.</p>}
            {entry.zabbix_name && entry.zabbix_asset_id !== entry.olt_id && <p className="inv-error">Vínculo Zabbix divergente.</p>}
            <p>{entry.evidence}</p>
          </>}
          {entry.issues.map(issue => <p key={issue} className="inv-error">{issue}</p>)}
          <p>{entry.point.join(', ')}</p>
          {accounting?.username === entry.username && <p role="status">{accounting.message}</p>}
          <div className="inv-tabs">
            <button disabled={busy} onClick={() => edit(entry)}>{entry.reviewed_at ? 'Revisar' : 'Associar'}</button>
            <button disabled={busy} onClick={() => void checkAccounting(entry.username)}>Conferir RADIUS</button>
            <button onClick={() => onLocate(entry.point)}><MapPin size={14} /> Localizar</button>
          </div>
        </article>)}
        {(offset > 0 || page?.has_more) && <div className="inv-tabs">
          <button disabled={!offset} onClick={() => setOffset(offset - 25)}>Anterior</button>
          <button disabled={!page?.has_more} onClick={() => setOffset(offset + 25)}>Próxima</button>
        </div>}
      </>}
      {view === 'manual' && <form className="inv-form" onSubmit={event => { event.preventDefault(); void preview(); }}>
        <fieldset disabled={busy} className="inv-stack correlation-fields">
          {fields.map(([key, label]) => <label key={key}>{label}
            <input required value={form[key]} onChange={event => { setForm({ ...form, [key]: event.target.value }); setReview(null); }}
              type={['slot', 'onu_id', 'longitude', 'latitude'].includes(key) ? 'number' : 'text'}
              step={['longitude', 'latitude'].includes(key) ? 'any' : undefined} />
          </label>)}
          <button className="inv-secondary">Validar associação</button>
        </fieldset>
      </form>}
      {view === 'import' && <form className="inv-form" onSubmit={event => { event.preventDefault(); void preview(); }}>
        <label>Arquivo JSON<input disabled={busy} type="file" accept=".json,application/json" onChange={event => void loadFile(event)} /></label>
        {demoEnabled && <button type="button" className="inv-secondary" disabled={busy} onClick={() => { setRaw(JSON.stringify(example, null, 2)); setReview(null); }}>Carregar exemplo fictício</button>}
        <label>Conteúdo do lote<textarea required disabled={busy} rows={7} value={raw} maxLength={2_500_000}
          onChange={event => { setRaw(event.target.value); setReview(null); }} /></label>
        <button className="inv-secondary" disabled={busy}>Validar lote</button>
      </form>}
      {review && <section className="inv-stack" aria-label="Resultado da validação">
        {review.results.map(result => <div key={result.row} className="inv-record">
          <strong>Linha {result.row} · {result.issues.length ? 'Revisão necessária' : 'Pronta para gravar'}</strong>
          {result.issues.map((issue, index) => <p key={index}>{kinds[issue.kind]} · {issue.detail}</p>)}
        </div>)}
        <button className="inv-secondary" disabled={busy || review.results.some(row => row.issues.length > 0)}
          onClick={() => void apply()}>Confirmar e gravar</button>
      </section>}
    </div>
  </aside>;
}
