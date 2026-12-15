import { useEffect, useState, type FormEvent } from 'react';

const endpoint = '/api/v1/noc/work-orders';
const titles = {
  new: 'Nova', acknowledged: 'Reconhecida', in_progress: 'Em atendimento',
  resolved: 'Concluída', cancelled: 'Cancelada',
} as const;
type State = keyof typeof titles;
type EndState = Exclude<State, 'new'>;
type Evidence = 'note' | 'measurement' | 'photo';
const eventTitles: Record<string, string> = {
  created: 'Abertura', assignment: 'Atribuição', transition: 'Mudança de etapa',
  note: 'Anotação', measurement: 'Medição óptica', photo: 'Foto',
};
interface Order {
  id: number; incident_id: number; title: string; team: string | null;
  status: State; revision: number; created_at: string; updated_at: string;
  acknowledged_at: string | null; started_at: string | null; closed_at: string | null;
  telemetry_resolved_at: number | null;
  olt_label: string | null; pon_label: string | null; site_code: string | null; area: string | null;
}
interface OrderEvent {
  id: number; kind: string; happened_at: string; note: string | null;
  status: State | null; team: string | null; measured_dbm: number | null;
  wavelength_nm: number | null; has_photo: boolean; actor: string | null;
}
type List = { rows: Order[]; next_before: number | null };
type Detail = { order: Order; events: OrderEvent[]; next_before: number | null };
const next: Partial<Record<State, EndState>> = { new: 'acknowledged', acknowledged: 'in_progress', in_progress: 'resolved' };
const nextLabels = { acknowledged: 'Reconhecer', in_progress: 'Iniciar atendimento', resolved: 'Concluir ordem', cancelled: 'Cancelar ordem' };
const wavelengths = [1270, 1310, 1490, 1550, 1577, 1625, 1650];

function date(value: string | number) {
  return new Date(typeof value === 'number' ? value * 1000 : value).toLocaleString('pt-BR');
}

async function request<T>(path = '', data?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(endpoint + path, {
    signal, cache: 'no-store', credentials: 'same-origin',
    ...(data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
  });
  if (!response.ok) {
    const problem: { detail?: unknown } = await response.json().catch(() => ({}));
    throw new Error(typeof problem.detail === 'string' ? problem.detail :
      response.status === 422 ? 'Confira os campos informados.' : 'Não foi possível acessar as ordens de serviço.');
  }
  return await response.json() as T;
}

async function photoBase64(file: File): Promise<string> {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 12_000_000)
    throw new Error('Selecione uma foto JPEG, PNG ou WebP de até 12 MB.');
  const image = await createImageBitmap(file);
  try {
    if (image.width * image.height > 40_000_000) throw new Error('Use uma foto com resolução de até 40 MP.');
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1400 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Seu navegador não pôde preparar a foto.');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.64, 0.48]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= 500_000) {
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error('Não foi possível ler a foto.'));
          reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
          reader.readAsDataURL(blob);
        });
      }
    }
    throw new Error('Não foi possível reduzir a foto a 500 kB. Envie uma menor.');
  } finally {
    image.close();
  }
}

export function WorkOrdersPanel({ incidentId = null, onResetIncident }: {
  incidentId?: number | null; onResetIncident?: () => void;
}) {
  const [list, setList] = useState<List | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [details, setDetails] = useState<Detail | null>(null);
  const [filter, setFilter] = useState<State | ''>('');
  const [cursor, setCursor] = useState<number | null>(null);
  const [eventCursor, setEventCursor] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [newForm, setNewForm] = useState(Boolean(incidentId));
  const [transition, setTransition] = useState<EndState | null>(null);
  const [evidenceKind, setEvidenceKind] = useState<Evidence>('note');
  const [shownPhoto, setShownPhoto] = useState<number | null>(null);

  useEffect(() => {
    setCursor(null); setList(null); setSelected(null); setNewForm(Boolean(incidentId)); setFilter('');
  }, [incidentId]);

  useEffect(() => {
    const abort = new AbortController();
    const params = new URLSearchParams();
    if (incidentId) params.set('incident_id', String(incidentId));
    else if (filter) params.set('status', filter);
    if (cursor !== null) params.set('before', String(cursor));
    setLoading(true);
    request<List>('?' + params, undefined, abort.signal)
      .then(result => {
        if (abort.signal.aborted) return;
        setList(old => cursor === null ? result : {
          ...result, rows: [...(old?.rows ?? []), ...result.rows.filter(row => !old?.rows.some(x => x.id === row.id))],
        });
        if (incidentId && result.rows[0]) { setSelected(result.rows[0].id); setNewForm(false); }
      })
      .catch(err => { if (!abort.signal.aborted) setError(err.message); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [incidentId, filter, cursor, reload]);

  useEffect(() => {
    const abort = new AbortController();
    if (selected !== null) request<Detail>(`/${selected}${eventCursor === null ? '' : '?before=' + eventCursor}`, undefined, abort.signal)
      .then(result => {
        if (abort.signal.aborted) return;
        setDetails(old => eventCursor === null || old?.order.id !== selected ? result : {
          ...result, events: [...old.events, ...result.events.filter(row => !old.events.some(x => x.id === row.id))],
        });
      })
      .catch(err => { if (!abort.signal.aborted) setError(err.message); });
    return () => abort.abort();
  }, [selected, reload, eventCursor]);

  function select(id: number | null) {
    if (id === selected && details?.order.id === id) return;
    if (id === selected) setReload(value => value + 1);
    setSelected(id); setDetails(null); setEventCursor(null); setTransition(null); setShownPhoto(null); setError('');
  }
  function update() {
    setCursor(null); setEventCursor(null); setReload(value => value + 1);
  }

  async function save(operation: () => Promise<Order>, success: string, form?: HTMLFormElement) {
    if (saving) return;
    setError(''); setNotice(''); setSaving(true);
    try {
      const result = await operation();
      if (selected !== result.id) select(result.id);
      setNewForm(false); setTransition(null); setNotice(success); update();
      form?.reset();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void save(() => request('', {
      incident_id: incidentId ?? Number(fields.get('incident')), title: fields.get('title'),
      team: String(fields.get('team')).trim() || null, note: String(fields.get('note')).trim() || null,
    }), 'Ordem criada.', form);
  }

  const detail = details?.order.id === selected ? details : null;
  const order = detail?.order;
  const active = order && order.status !== 'resolved' && order.status !== 'cancelled';
  const upcoming = order ? next[order.status] : undefined;

  return <section className="inv-stack" aria-label="Ordens de serviço">
    <h3>Ordens de serviço</h3>
    <p className="inv-muted">Organize o atendimento de incidentes reais. Encerrar a ordem não confirma recuperação da rede.</p>
    {error && <p role="alert" className="inv-error">{error}</p>}
    {notice && <p role="status" className="inv-success">{notice}</p>}
    {incidentId ? <div className="inv-actions">
      <strong>Incidente #{incidentId}</strong>
      {onResetIncident && <button className="inv-secondary" type="button" onClick={onResetIncident}>Ver todas as ordens</button>}
    </div> : <label className="inv-form">Estado da ordem<select value={filter} onChange={event => {
      setList(null); setCursor(null); setFilter(event.target.value as State | '');
    }}>
      <option value="">Todos</option>{Object.entries(titles).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
    </select></label>}
    <div className="inv-actions">
      <button className="inv-secondary" disabled={loading || saving} type="button" onClick={() => { setError(''); update(); }}>Atualizar ordens</button>
      {!(incidentId && list?.rows.length) && <button className="inv-secondary" type="button" onClick={() => setNewForm(value => !value)}>
        {newForm ? 'Fechar formulário' : 'Nova ordem'}
      </button>}
    </div>
    {newForm && !(incidentId && list?.rows.length) && <form className="inv-form inv-record" onSubmit={create}>
      <fieldset className="inv-form" disabled={saving}>
        {!incidentId && <label>ID do incidente real<input name="incident" type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} required /></label>}
        <label>Título<input key={incidentId ?? 'manual'} name="title" minLength={4} maxLength={160} required
          defaultValue={incidentId ? `Atendimento do incidente #${incidentId}` : ''}/></label>
        <label>Equipe (opcional)<input name="team" minLength={2} maxLength={100}/></label>
        <label>Nota inicial (opcional)<textarea name="note" maxLength={2000}/></label>
        <button className="inv-primary" type="submit">Criar ordem</button>
      </fieldset>
    </form>}
    {loading && <p role="status">Consultando ordens…</p>}
    {list && !list.rows.length && !loading && <p>Nenhuma ordem encontrada.</p>}
    {list?.rows.map(row => <article className="inv-record inv-stack" key={row.id}>
      <strong>OS #{row.id} · {titles[row.status]} · {row.title}</strong>
      <small>Incidente #{row.incident_id} · {row.team ?? 'Sem equipe'} · {date(row.created_at)}</small>
      <button className="inv-secondary" type="button" aria-pressed={selected === row.id} onClick={() => select(row.id)}>Ver ordem #{row.id}</button>
    </article>)}
    {list?.next_before !== null && list?.next_before !== undefined && <button type="button" className="inv-secondary"
      disabled={loading} onClick={() => setCursor(list.next_before)}>Carregar mais ordens</button>}
    {selected !== null && !order && !error && <p role="status">Consultando detalhes…</p>}
    {order && <article className="inv-record inv-stack" aria-label={`Detalhes da ordem ${order.id}`}>
      <div className="inv-record-title"><strong>OS #{order.id}: {order.title}</strong><span>{titles[order.status]}</span></div>
      <p>{[order.site_code, order.olt_label, order.pon_label, order.area].filter(Boolean).join(' · ') || 'Escopo não identificado'}</p>
      <p>Incidente #{order.incident_id}: {order.telemetry_resolved_at === null ? 'sem recuperação registrada' : `recuperado em ${date(order.telemetry_resolved_at)}`}</p>
      <p>Equipe: {order.team ?? 'Sem equipe'}</p>
      <small>Abertura {date(order.created_at)}
        {order.acknowledged_at && ` · Reconhecimento ${date(order.acknowledged_at)}`}
        {order.started_at && ` · Início ${date(order.started_at)}`}
        {order.closed_at && ` · Encerramento ${date(order.closed_at)}`}</small>
      {active && <>
        <form className="inv-form" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const team = new FormData(form).get('team');
          void save(() => request(`/${order.id}/assign`, { revision: order.revision, team }), 'Equipe atribuída.', form);
        }}>
          <label>Atribuir equipe<input name="team" key={order.team} defaultValue={order.team ?? ''} required minLength={2} maxLength={100}/></label>
          <button className="inv-secondary" disabled={saving}>Salvar equipe</button>
        </form>
        <div className="inv-actions">
          {upcoming && <button className="inv-primary" type="button" disabled={saving || upcoming === 'in_progress' && !order.team}
            onClick={() => setTransition(upcoming)}>{nextLabels[upcoming]}</button>}
          <button className="inv-danger" type="button" disabled={saving} onClick={() => setTransition('cancelled')}>Cancelar ordem</button>
        </div>
        {transition && <form className="inv-form" key={transition} onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void save(() => request(`/${order.id}/transition`, {
            revision: order.revision, status: transition, note: String(fields.get('note')).trim() || null,
            confirmed: fields.get('confirm') === 'on',
          }), 'Situação da ordem atualizada.');
        }}>
          <label>{transition === 'resolved' || transition === 'cancelled' ? 'Solução ou motivo' : 'Nota da etapa (opcional)'}
            <textarea name="note" required={['resolved', 'cancelled'].includes(transition)} maxLength={2000}/>
          </label>
          {['resolved', 'cancelled'].includes(transition) && <label className="inv-check">
            <input name="confirm" type="checkbox" required/> Confirmo o encerramento desta ordem
          </label>}
          <div className="inv-actions">
            <button className="inv-primary" disabled={saving}>Confirmar etapa</button>
            <button className="inv-secondary" disabled={saving} type="button" onClick={() => setTransition(null)}>Voltar</button>
          </div>
        </form>}
        <form className="inv-form" key={order.id + evidenceKind} onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget, fields = new FormData(form);
          void save(async () => {
            const data: Record<string, unknown> = { revision: order.revision, kind: evidenceKind, note: fields.get('note') };
            if (evidenceKind === 'measurement') {
              data.measured_dbm = Number(fields.get('dbm')); data.wavelength_nm = Number(fields.get('wavelength'));
            } else if (evidenceKind === 'photo') {
              const file = fields.get('photo');
              if (!(file instanceof File && file.size)) throw new Error('Selecione a foto.');
              data.photo_base64 = await photoBase64(file);
            }
            return await request(`/${order.id}/evidence`, data);
          }, 'Evidência registrada.', form);
        }}>
          <label>Tipo de evidência<select value={evidenceKind} disabled={saving} onChange={event => setEvidenceKind(event.target.value as Evidence)}>
            <option value="note">Anotação</option><option value="measurement">Medição óptica</option><option value="photo">Foto</option>
          </select></label>
          <label>Descrição da evidência<textarea name="note" required maxLength={2000}/></label>
          {evidenceKind === 'measurement' && <div className="inv-grid">
            <label>Potência (dBm)<input name="dbm" type="number" min={-100} max={30} step={0.01} required /></label>
            <label>Comprimento de onda (nm)<select required name="wavelength">{wavelengths.map(n => <option key={n} value={n}>{n}</option>)}</select></label>
          </div>}
          {evidenceKind === 'photo' && <label>Foto de campo<input name="photo" type="file" required accept="image/jpeg,image/png,image/webp"/></label>}
          <small>Não registre dados de clientes, segredos ou imagens de pessoas.</small>
          <button className="inv-secondary" disabled={saving}>Registrar evidência</button>
        </form>
      </>}
      <h4>Histórico da ordem</h4>
      {detail?.events.map(entry => <article className="inv-record inv-stack" key={entry.id}>
        <strong>{eventTitles[entry.kind] ?? entry.kind}{entry.status && ` · ${titles[entry.status]}`}</strong>
        <small>{date(entry.happened_at)} · {entry.actor ?? 'Operação local'}</small>
        {entry.team && <p>Equipe: {entry.team}</p>}
        {entry.note && <p>{entry.note}</p>}
        {entry.measured_dbm !== null && <p>{entry.measured_dbm.toLocaleString('pt-BR')} dBm · {entry.wavelength_nm} nm</p>}
        {entry.has_photo && <button className="inv-secondary" type="button" aria-expanded={shownPhoto === entry.id}
          onClick={() => setShownPhoto(shownPhoto === entry.id ? null : entry.id)}>{shownPhoto === entry.id ? 'Ocultar foto' : 'Ver foto'}</button>}
        {entry.has_photo && shownPhoto === entry.id &&
          <img src={`${endpoint}/${order.id}/photos/${entry.id}`} alt="Foto de evidência registrada na ordem" loading="lazy" style={{ maxWidth: '100%' }}/>}
      </article>)}
      {detail?.next_before !== null && detail?.next_before !== undefined &&
        <button type="button" className="inv-secondary" onClick={() => setEventCursor(detail.next_before)}>Carregar mais eventos</button>}
    </article>}
  </section>;
}
