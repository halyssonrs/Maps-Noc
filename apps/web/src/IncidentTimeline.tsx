import { useEffect, useState } from 'react';
import { Activity, CheckCircle2, ClipboardList, Flag } from 'lucide-react';
import type { RecordedIncident } from './noc';
import { sampleTime } from './monitoring';
import { projectOrderEvents, timelineEntries, type TimelineEntry, type TimelineOrder } from './incidentTimelineModel';
import './incidentTimeline.css';

const endpoint = '/api/v1/noc/work-orders';
const icons = { opening: Flag, impact: Activity, recovery: CheckCircle2, order: ClipboardList };
type Detail = { order: TimelineOrder; events: unknown; next_before: number | null };
type LoadState =
  | { status: 'loading' | 'none' | 'error' }
  | { status: 'ready'; order: TimelineOrder; events: TimelineEntry[]; next: number | null; pages: number };
const maxPages = 5;

const positiveId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(endpoint + path, { cache: 'no-store', credentials: 'same-origin', signal });
  if (!response.ok) throw new Error('Ordens de serviço indisponíveis.');
  return response.json() as Promise<T>;
}

function TimelineBody({ incident }: { incident: RecordedIncident }) {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [cursor, setCursor] = useState<{ id: number; before: number } | null>(null);
  const [pageError, setPageError] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (incident.mode !== 'live' || !positiveId(incident.id)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort('timeout'), 10_000);
    if (!cursor) setState({ status: 'loading' });
    setPageError(false);
    async function load() {
      const signal = controller.signal;
      let id = cursor?.id;
      if (!id) {
        const list = await read<{ rows: TimelineOrder[] }>('?incident_id=' + incident.id, signal);
        if (signal.aborted) return;
        if (!Array.isArray(list.rows)) throw new Error('Resposta de ordens inválida.');
        const order = list.rows.find(row => row && row.incident_id === incident.id && positiveId(row.id));
        if (!order) { setState({ status: 'none' }); return; }
        id = order.id;
      }
      const detail = await read<Detail>('/' + id + (cursor ? '?before=' + cursor.before : ''), signal);
      if (signal.aborted) return;
      if (detail.order?.id !== id || detail.order.incident_id !== incident.id || !Array.isArray(detail.events))
        throw new Error('Registro não vinculado.');
      const order: TimelineOrder = {
        id, incident_id: detail.order.incident_id, status: detail.order.status,
        created_at: detail.order.created_at, acknowledged_at: detail.order.acknowledged_at,
        started_at: detail.order.started_at, closed_at: detail.order.closed_at,
      };
      const events = projectOrderEvents(detail.events);
      const next = positiveId(detail.next_before) && (!cursor || detail.next_before < cursor.before) ? detail.next_before : null;
      setState(previous => {
        const append = Boolean(cursor) && previous.status === 'ready';
        return { status: 'ready', order, events: append ? [...previous.events, ...events] : events,
          pages: append ? previous.pages + 1 : 1, next };
      });
    }
    void load().catch(() => {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
      if (cursor) setPageError(true); else setState({ status: 'error' });
    }).finally(() => window.clearTimeout(timer));
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [incident.id, incident.mode, cursor, revision]);

  const order = state.status === 'ready' ? state.order : undefined;
  const entries = timelineEntries(incident, order, state.status === 'ready' ? state.events : undefined);
  const paging = state.status === 'ready' && cursor !== null && state.next === cursor.before && !pageError;
  return <section className="incident-timeline" aria-label="Linha do tempo do incidente">
    <p className="incident-timeline-origin"><strong>{incident.mode === 'demo' ? 'Demonstração' : 'Histórico persistido'}</strong>
      {incident.mode === 'live' && ' · não representa estado ao vivo'}</p>
    {entries.length > 0 ? <ol>
      {entries.map(row => {
        const Icon = icons[row.kind];
        return <li key={row.key} data-kind={row.kind}>
          <span className="incident-timeline-mark" aria-hidden="true"><Icon size={15} /></span>
          <div><small>{row.source === 'order' ? 'ORDEM DE SERVIÇO' : 'INCIDENTE'}</small>
            <strong>{row.title}</strong>
            <time dateTime={new Date(row.at * 1000).toISOString()}>{sampleTime(row.at)}</time>
            {row.detail && <p>{row.detail}</p>}
          </div>
        </li>;
      })}
    </ol> : <p>Não há horários válidos registrados para este incidente.</p>}
    {incident.resolved_at === null && <p>Recuperação ainda não registrada neste histórico.</p>}
    <p>Somente marcos com horário registrado. Evoluções intermediárias não são estimadas.</p>
    {incident.mode === 'live' && <>
      {state.status === 'loading' && <p role="status">Consultando ordem de serviço vinculada…</p>}
      {state.status === 'none' && <p>Nenhuma ordem de serviço vinculada.</p>}
      {(state.status === 'error' || pageError) && <div>
        <p role="status">Não foi possível consultar {pageError ? 'mais eventos da ordem' : 'a ordem de serviço'}. Os marcos do incidente continuam disponíveis.</p>
        <button className="inv-secondary" type="button" onClick={() => setRevision(n => n + 1)}>Tentar consultar ordem novamente</button>
      </div>}
      {state.status === 'ready' && state.next !== null && state.pages < maxPages && !pageError &&
        <button className="inv-secondary" type="button" disabled={paging}
          onClick={() => state.next && setCursor({ id: state.order.id, before: state.next })}>
          {paging ? 'Consultando eventos…' : 'Carregar eventos anteriores da ordem'}
        </button>}
      {state.status === 'ready' && state.next !== null && state.pages >= maxPages &&
        <p>Limite da linha do tempo atingido. Consulte o restante em Ordens de serviço.</p>}
    </>}
  </section>;
}

export function IncidentTimeline({ incident }: { incident: RecordedIncident }) {
  const [open, setOpen] = useState(false);
  return <details className="incident-timeline-disclosure" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Linha do tempo</summary>
    {open && <TimelineBody key={incident.mode + ':' + incident.id} incident={incident} />}
  </details>;
}
