import { useMemo, useState } from 'react';
import { Crosshair, ExternalLink } from 'lucide-react';
import type { Coordinate } from './data';
import { validPosition } from './geography';
import type { Inventory } from './inventory';

const labels = { pop: 'POP', cto: 'CTO', splice: 'Caixa de emenda', cable: 'Cabo' } as const;
type DestinationKind = keyof typeof labels;
type CableEnd = 'A' | 'Z';
type Entry = {
  id: number; code: string; name: string;
  point: Coordinate | null;
  ends?: Record<CableEnd, Coordinate | null>;
};
const resultLimit = 100;
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
const coordinate = (raw: unknown): Coordinate | null => validPosition(raw) && (raw[0] !== 0 || raw[1] !== 0) ? [raw[0], raw[1]] : null;

function pointRecord(row: Inventory['sites'][number]): Entry {
  return {
    id: row.id, code: row.code, name: row.name,
    point: row.geometry?.type === 'Point' ? coordinate(row.geometry.coordinates) : null,
  };
}

function destinations(data: Inventory, kind: DestinationKind): Entry[] {
  if (kind === 'pop') return data.sites.map(pointRecord);
  if (kind !== 'cable') return data.assets.filter(row => row.kind === kind).map(pointRecord);
  return data.cables.map(row => {
    const points = row.geometry?.type === 'LineString' ? row.geometry.coordinates : null;
    return {
      id: row.id, code: row.code, name: row.name, point: null,
      ends: points && points.length >= 2
        ? { A: coordinate(points[0]), Z: coordinate(points[points.length - 1]) }
        : { A: null, Z: null },
    };
  });
}

export function googleMapsDirections(point: Coordinate): string | null {
  if (!coordinate(point)) return null;
  // Public Directions URL, not a Directions API request. No customer, item
  // code, current location or route geometry is included.
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('destination', `${point[1].toFixed(6)},${point[0].toFixed(6)}`);
  url.searchParams.set('travelmode', 'driving');
  return url.href;
}

export function FieldRoutes({ data, onLocate, onClear }: { data: Inventory; onLocate: (point: Coordinate) => void; onClear?: () => void }) {
  const [kind, setKind] = useState<DestinationKind>('pop');
  const [search, setSearch] = useState('');
  const [entryId, setEntryId] = useState('');
  const [end, setEnd] = useState<CableEnd | ''>('');
  const entries = useMemo(() => destinations(data, kind).sort((a, b) => collator.compare(a.code, b.code)), [data, kind]);
  const found = useMemo(() => {
    const match = normalize(search.trim());
    return entries.filter(row => normalize(`${row.code} ${row.name}`).includes(match));
  }, [entries, search]);
  const entry = found.slice(0, resultLimit).find(row => String(row.id) === entryId);
  const point = entry ? (kind === 'cable' ? end && entry.ends?.[end] : entry.point) : null;
  const route = point ? googleMapsDirections(point) : null;
  const resetSelection = () => { setEntryId(''); setEnd(''); onClear?.(); };

  return <section className="inv-stack" aria-label="Rotas de campo">
    <h3>Rotas para equipes de campo</h3>
    <p className="inv-muted">Escolha um ponto da infraestrutura. O Maps NOC não calcula o percurso viário e não compartilha dados do cliente. Ao abrir o Google Maps, somente as coordenadas do destino seguem no link.</p>
    <div className="inv-form inv-stack">
      <label>Tipo de destino
        <select value={kind} onChange={e => { setKind(e.target.value as DestinationKind); setSearch(''); resetSelection(); }}>
          {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>Buscar destino por código ou nome
        <input type="search" value={search} onChange={e => { setSearch(e.target.value); resetSelection(); }} maxLength={120} />
      </label>
      {found.length > resultLimit && <small>Exibindo os primeiros {resultLimit} de {found.length} resultados. Refine a busca.</small>}
      <label>Destino da equipe
        <select value={entryId} onChange={e => { setEntryId(e.target.value); setEnd(''); onClear?.(); }}>
          <option value="">Selecione um destino</option>
          {found.slice(0, resultLimit).map(row => <option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}
        </select>
      </label>
      {!found.length && <small>Nenhum destino cadastrado para esta busca.</small>}
      {entry && kind === 'cable' && <label>Ponta de acesso
        <select value={end} onChange={e => { setEnd(e.target.value as CableEnd | ''); onClear?.(); }}>
          <option value="">Confirme uma ponta do traçado</option>
          <option value="A" disabled={!entry.ends?.A}>Ponta A (primeiro vértice)</option>
          <option value="Z" disabled={!entry.ends?.Z}>Ponta Z (último vértice)</option>
        </select>
      </label>}
    </div>
    {entry && !point && (kind !== 'cable' || !entry.ends?.A && !entry.ends?.Z) &&
      <p role="status">Este destino não tem coordenadas cadastradas válidas.</p>}
    {point && route && <article className="inv-record inv-stack">
      <strong>{entry?.code} · {entry?.name}{kind === 'cable' && ` · Ponta ${end}`}</strong>
      <small>Latitude {point[1].toFixed(6)} · Longitude {point[0].toFixed(6)}</small>
      <small>Confira o acesso de campo ao ponto cadastrado. Informe a origem ou use a posição do dispositivo no Google Maps, se desejar.</small>
      <div className="inv-actions">
        <button className="inv-secondary" type="button" onClick={() => onLocate(point)}><Crosshair size={16} /> Ver destino no mapa</button>
        <a className="inv-secondary" href={route} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
          <ExternalLink size={16} /> Abrir rota no Google Maps
        </a>
      </div>
    </article>}
  </section>;
}
