import type { RecordedIncident } from './noc';

export type TimelineEntry = {
  key: string; at: number; source: 'incident' | 'order';
  kind: 'opening' | 'impact' | 'recovery' | 'order'; title: string; detail?: string;
};

// Only structural fields are projected. Never put OS note, actor, team,
// photo or any subscriber identifier into this cross-workflow view.
export type TimelineOrder = {
  id: number; incident_id: number; status: string;
  created_at: string; acknowledged_at: string | null; started_at: string | null; closed_at: string | null;
};

const orderEventTitles: Record<string, string> = {
  assignment: 'Atribuição registrada',
  note: 'Anotação registrada',
  measurement: 'Medição óptica registrada',
  photo: 'Foto registrada',
};

const validSeconds = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 8.64e12;

function orderTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const t = Date.parse(value) / 1000;
  return validSeconds(t) ? t : null;
}

export function projectOrderEvents(events: unknown): TimelineEntry[] {
  if (!Array.isArray(events)) return [];
  return events.slice(0, 50).flatMap((event: unknown): TimelineEntry[] => {
    if (!event || typeof event !== 'object') return [];
    const { id, kind, happened_at } = event as Record<string, unknown>;
    const at = orderTimestamp(happened_at);
    const title = typeof kind === 'string' && Object.hasOwn(orderEventTitles, kind) ? orderEventTitles[kind] : undefined;
    return at === null || !title || typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0
      ? [] : [{ key: 'e:' + id, at, source: 'order', kind: 'order', title }];
  });
}

export function timelineEntries(incident: RecordedIncident, order?: TimelineOrder, events: TimelineEntry[] = []): TimelineEntry[] {
  const journal: TimelineEntry[] = [];
  const opened = incident.opened_at;
  const closed = incident.resolved_at;
  if (validSeconds(opened)) journal.push({ key: 'open', at: opened, source: 'incident', kind: 'opening', title: 'Abertura registrada' });
  const impact = incident.impact;
  if (impact && validSeconds(impact.at) && validSeconds(opened) && impact.at >= opened &&
      (closed === null || validSeconds(closed) && impact.at <= closed)) {
    const counts = [impact.offline, impact.total, impact.unknown].every(n => Number.isSafeInteger(n) && n >= 0);
    journal.push({ key: 'impact', at: impact.at, source: 'incident', kind: 'impact', title: 'Última evidência de impacto registrada',
      detail: impact.radius_available && counts ? `${impact.offline} de ${impact.total} offline observados · ${impact.unknown} sem evidência`
        : 'Quantidade offline sem confirmação.' });
  }
  if (validSeconds(closed) && (!validSeconds(opened) || closed >= opened)) journal.push({
    key: 'recovery', at: closed, source: 'incident', kind: 'recovery', title: 'Recuperação da rede registrada',
  });
  if (incident.mode === 'live' && order && order.incident_id === incident.id) {
    const milestones = [
      ['created', order.created_at, 'Ordem de serviço aberta'],
      ['ack', order.acknowledged_at, 'Ordem reconhecida'],
      ['started', order.started_at, 'Atendimento iniciado'],
      ['closed', order.closed_at, order.status === 'cancelled' ? 'Ordem cancelada' : 'Ordem encerrada'],
    ] as const;
    for (const [key, value, title] of milestones) {
      const at = orderTimestamp(value);
      if (at !== null) journal.push({ key, at, source: 'order', kind: 'order', title,
        detail: key === 'closed' ? 'Encerramento da ordem não confirma recuperação da rede.' : undefined });
    }
    journal.push(...events);
  }
  return [...new Map(journal.map(row => [row.key, row])).values()].sort((a, b) => a.at - b.at);
}
