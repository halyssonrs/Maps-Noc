import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { Inventory } from './inventory';

export type MaintenanceScope = 'pop' | 'olt' | 'pon' | 'backbone';
export type WindowRecord = {
  id: number; scope: MaintenanceScope; target_id: number; target_label: string;
  starts_at: number; ends_at: number; reason: string; suppress_telegram: boolean;
  created_at: number; cancelled_at: number | null; cancellation_reason?: string | null;
  state?: 'scheduled' | 'active' | 'ended' | 'cancelled';
};

const scopeLabels: Record<MaintenanceScope, string> = { pop: 'POP', olt: 'OLT', pon: 'Porta PON', backbone: 'Enlace backbone' };
const stateLabels = { scheduled: 'Programada', active: 'Ativa', ended: 'Encerrada', cancelled: 'Cancelada' };
const root = '/api/v1/noc/maintenance';
type Page = { rows: WindowRecord[]; next: number | null };
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dt = (seconds: number) => {
  const date = new Date(seconds * 1000);
  return date.toLocaleString('pt-BR', { hour12: false, timeZoneName: 'short' }) +
    (timezone === 'UTC' ? '' : ' (' + date.toLocaleString('pt-BR', { timeZone: 'UTC', hour12: false }) + ' UTC)');
};
function toUtc(value: FormDataEntryValue | null) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('Data inválida.');
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('Data inválida.');
  const local = new Date(date.getTime() - date.getTimezoneOffset()*60_000).toISOString().slice(0, 16);
  if (local !== value) throw new Error('Horário local inexistente neste fuso. Escolha outra hora.');
  return date.toISOString();
}

async function submit(path: string, values: object) {
  const response = await fetch(root + path, {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.detail === 'string' ? body.detail : 'Confira os campos e a permissão administrativa.');
  }
}

export function MaintenancePanel({ inventory, backbone, canEdit, canMute }: { inventory: Inventory | null; backbone?: { id: number; code: string }[]; canEdit: boolean; canMute: boolean }) {
  const [page, setPage] = useState<Page | null>(null);
  const [scope, setScope] = useState<MaintenanceScope>('pon');
  const [history, setHistory] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [cancelling, setCancelling] = useState<number | null>(null);
  const targets = useMemo(() => {
    if (scope === 'backbone') return (backbone ?? inventory?.backbone ?? []).map(row => [row.id, row.code] as const);
    if (!inventory) return [];
    if (scope === 'pop') return inventory.sites.map(row => [row.id, row.code] as const);
    const olts = new Map(inventory.assets.filter(row => row.kind === 'olt').map(row => [row.id, row.code]));
    if (scope === 'olt') return [...olts.entries()];
    return inventory.ports.filter(row => row.kind === 'pon' && olts.has(row.asset_id))
      .map(row => [row.id, olts.get(row.asset_id) + ' / ' + row.label] as const);
  }, [scope, inventory, backbone]);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams();
    if (history) query.set('history', 'true');
    if (cursor !== null) query.set('before', String(cursor));
    setLoading(true);
    setError('');
    setPage(null);
    fetch(root + '?' + query, { signal: controller.signal, credentials: 'same-origin' })
      .then(response => {
        if (!response.ok) throw new Error('Não foi possível consultar as janelas. Confira a atualização da API e do banco.');
        return response.json() as Promise<Page>;
      })
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Consulta indisponível.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [history, cursor, refresh]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true); setError(''); setNote('');
    try {
      await submit('', {
        scope, target_id: Number(data.get('target')), reason: data.get('reason'),
        starts_at: toUtc(data.get('start')), ends_at: toUtc(data.get('end')),
        suppress_telegram: data.get('mute') === 'on', confirmed: data.get('confirmed') === 'on',
      });
      form.reset();
      setHistory(false); setCursor(null); setRefresh(n => n+1); setNote('Janela programada. Nenhum equipamento foi alterado.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao programar.'); }
    finally { setBusy(false); }
  }

  async function cancel(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError(''); setNote('');
    try {
      await submit('/' + id + '/cancel', { reason: data.get('reason'), confirmed: data.get('confirmed') === 'on' });
      setCancelling(null); setRefresh(n => n+1); setNote('Janela cancelada. O registro foi preservado no histórico.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao cancelar.'); }
    finally { setBusy(false); }
  }

  return <section aria-label="Manutenção programada" className="inv-stack">
    <h3>Manutenção programada</h3>
    <p className="inv-muted">Sinaliza uma janela planejada sem alterar a telemetria, o inventário ou equipamentos.</p>
    {canEdit && <form className="inv-form" onSubmit={event => void create(event)}>
      <label>Escopo<select value={scope} disabled={busy} onChange={event => setScope(event.target.value as MaintenanceScope)}>
        {Object.entries(scopeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Alvo<select key={scope} name="target" required defaultValue="" disabled={busy || !targets.length}>
        <option value="">Selecione no inventário</option>{targets.map(([id, code]) => <option key={id} value={id}>{code}</option>)}
      </select></label>
      <div className="inv-grid">
        <label>Início (horário local)<input name="start" type="datetime-local" required /></label>
        <label>Fim (horário local)<input name="end" type="datetime-local" required /></label>
      </div>
      <small>Fuso deste navegador: {timezone}. O horário é convertido para UTC ao salvar.</small>
      <label>Motivo<input name="reason" minLength={4} maxLength={240} required /></label>
      {canMute && scope !== 'backbone' && <label><span><input name="mute" type="checkbox" /> Suprimir somente novas aberturas Telegram no escopo durante a janela</span></label>}
      {!canMute && <small>Suprimir avisos exige sessão administrativa autenticada.</small>}
      {scope === 'backbone' && <small>Enlaces de backbone recebem apenas a sinalização no NOC e no mapa.</small>}
      <label><span><input name="confirmed" type="checkbox" required /> Confirmo o alvo, os horários no fuso indicado e as opções da janela.</span></label>
      <button className="inv-primary" disabled={busy || !targets.length}>Programar janela</button>
    </form>}
    <div className="inv-grid">
      <button className="inv-secondary" type="button" aria-pressed={!history} onClick={() => { setCursor(null); setHistory(false); }}>Vigentes e próximas</button>
      <button className="inv-secondary" type="button" aria-pressed={history} onClick={() => { setCursor(null); setHistory(true); }}>Histórico de janelas</button>
    </div>
    {loading && <p role="status">Consultando janelas…</p>}
    {note && <p role="status">{note}</p>}
    {error && <p role="alert" className="inv-error">{error}</p>}
    {page && page.rows.length === 0 && <p>Nenhuma janela neste recorte.</p>}
    {page?.rows.map(row => <article key={row.id} className="inv-record inv-stack">
      <strong>#{row.id} · {scopeLabels[row.scope]} {row.target_label} · {row.state && stateLabels[row.state]}</strong>
      <p>{dt(row.starts_at)} até {dt(row.ends_at)}</p>
      <p>{row.reason} · {row.suppress_telegram ? 'Suprime novas aberturas no escopo' : 'Somente sinalização'}</p>
      {row.cancelled_at !== null && <p>Cancelada em {dt(row.cancelled_at)} · {row.cancellation_reason}</p>}
      {canEdit && (canMute || !row.suppress_telegram) && (row.state === 'active' || row.state === 'scheduled') && (cancelling !== row.id
        ? <button type="button" className="inv-secondary" onClick={() => setCancelling(row.id)}>Cancelar janela #{row.id}</button>
        : <form className="inv-form" onSubmit={event => void cancel(event, row.id)}>
          <label>Motivo do cancelamento<input name="reason" minLength={4} maxLength={240} required /></label>
          <label><span><input name="confirmed" type="checkbox" required /> Confirmo o cancelamento, sem excluir o registro.</span></label>
          <button className="inv-primary" disabled={busy}>Confirmar cancelamento</button>
          <button type="button" className="inv-secondary" onClick={() => setCancelling(null)}>Voltar</button>
        </form>)}
    </article>)}
    {page?.next != null && <button type="button" className="inv-secondary" onClick={() => setCursor(page.next)}>Janelas anteriores</button>}
  </section>;
}
