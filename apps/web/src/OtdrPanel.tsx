import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { Inventory } from './inventory';
import type { Coordinate } from './data';
import { estimateSorPoint, readSor, surveyRoute, type SorTrace } from './otdrSor';

const meters = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const decibels = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const pageSize = 25;

function eventLabel(code: string) {
  if (code[1] === 'E' || code[1] === 'D' || code.endsWith('LE')) return 'Fim indicado pelo OTDR';
  if (code[1] === 'O') return 'Fora da faixa medida';
  if (code[0] === '0') return 'Não reflexivo';
  if (code[0] === '1') return 'Reflexivo';
  if (code[0] === '2') return 'Reflexão saturada';
  return 'Tipo não identificado';
}

export function OtdrPanel({ data, onLocate, onClear }: {
  data: Inventory; onLocate: (point: Coordinate) => void; onClear?: () => void;
}) {
  const [cableId, setCableId] = useState('');
  const [direction, setDirection] = useState<'' | 'A' | 'Z'>('');
  const [start, setStart] = useState('');
  const [length, setLength] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [file, setFile] = useState<{ name: string; trace: SorTrace } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [selectedEvent, setSelectedEvent] = useState<number | null>(null);
  const generation = useRef(0);
  const cable = data.cables.find(row => String(row.id) === cableId);
  const route = useMemo(() => surveyRoute(cable?.geometry?.coordinates), [cable?.geometry]);
  const startM = start.trim() ? Number(start) : NaN;
  const lengthM = length.trim() ? Number(length) : NaN;
  const measured = cable?.measured_m;
  const reserve = cable?.reserve_m ?? 0;
  const physicalTrace = file && (file.trace.traceType === 'ST' || file.trace.traceType === 'RT');
  const configured = Boolean(physicalTrace && route && direction && Number.isFinite(startM) &&
    Math.abs(startM) <= 1000000 && Number.isFinite(lengthM) && lengthM > 0 && lengthM <= 1000000);
  const invalidate = () => { setConfirmed(false); setSelectedEvent(null); onClear?.(); };

  async function load(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const chosen = input.files?.[0];
    input.value = '';
    if (!chosen) return;
    const ticket = ++generation.current;
    invalidate();
    setPage(0);
    setFile(null);
    setLoading(true);
    setError('');
    try {
      const trace = await readSor(chosen);
      if (ticket === generation.current) setFile({ name: chosen.name, trace });
    } catch (failure) {
      if (ticket === generation.current) setError(failure instanceof Error ? failure.message : 'Não foi possível ler o SOR.');
    } finally {
      if (ticket === generation.current) setLoading(false);
    }
  }

  return <section className="inv-stack" aria-label="Importação de eventos OTDR">
    <h3>Importar eventos OTDR (.sor)</h3>
    <p className="inv-muted">Leitura local de eventos registrados no SOR Telcordia 2.x. O arquivo não é enviado nem gravado. O ponto no mapa é uma estimativa, não uma confirmação de rompimento.</p>
    <label className="inv-form">Arquivo OTDR (.sor)
      <input type="file" accept=".sor" onChange={event => void load(event)} />
    </label>
    {loading && <p role="status">Conferindo arquivo e eventos…</p>}
    {error && <p role="alert" className="inv-error">{error}</p>}
    {file && <>
      <div className="inv-record inv-stack">
        <strong>{file.name}</strong>
        <small>SOR {file.trace.version.toFixed(2)} · {meters.format(file.trace.wavelength)} nm · IOR {file.trace.ior.toLocaleString('pt-BR', { maximumFractionDigits: 5 })} · {file.trace.events.length} evento(s)</small>
        <small>Offsets gravados: aquisição {meters.format(file.trace.acquisitionOffsetM)} m; painel {meters.format(file.trace.frontPanelOffsetM)} m. Não são subtraídos dos eventos: informe a leitura da ponta real do cabo no próprio traço.</small>
        {!physicalTrace && <small>Traço {file.trace.traceType.trim() || 'sem tipo'}: somente consulta. A localização é aceita para medições diretas ou reversas.</small>}
        <button className="inv-secondary" type="button" onClick={() => { generation.current++; setFile(null); invalidate(); }}>Descartar arquivo</button>
      </div>
      <div className="inv-form inv-stack">
        <label>Cabo do inventário
          <select value={cableId} onChange={e => { setCableId(e.target.value); setStart(''); setLength(''); setDirection(''); invalidate(); }}>
            <option value="">Escolha o cabo medido</option>
            {data.cables.map(row => <option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}
          </select>
        </label>
        {cable && (route
          ? <small>Traçado {meters.format(route.length)} m · Metragem medida {measured != null ? `${meters.format(measured)} m` : 'não cadastrada'} · Reserva cadastrada {meters.format(reserve)} m</small>
          : <p className="inv-error">Este cabo não tem um traçado WGS84 utilizável.</p>)}
        <label>Ponta da medição
          <select value={direction} onChange={e => { setDirection(e.target.value as '' | 'A' | 'Z'); invalidate(); }}>
            <option value="">Confirme a ponta de partida</option>
            <option value="A">Ponta A → Z (primeiro vértice do traçado)</option>
            <option value="Z">Ponta Z → A (último vértice do traçado)</option>
          </select>
        </label>
        <label>Leitura no início do cabo (m)
          <input type="number" step="any" inputMode="decimal" value={start} onChange={e => { setStart(e.target.value); invalidate(); }} placeholder="Ex.: 150 (bobina de lançamento)" />
        </label>
        <small>Informe a distância que o OTDR mostra no ponto onde começa o cabo selecionado. Use 0 apenas se o equipamento já zerou nessa ponta.</small>
        <label>Comprimento físico do cabo A–Z (m)
          <input type="number" step="any" min="0" inputMode="decimal" value={length} onChange={e => { setLength(e.target.value); invalidate(); }} placeholder="Inclua folgas e reservas do cabo" />
        </label>
        <small>Use o comprimento conhecido, não a distância do fim de fibra de um traço interrompido. A escala distribui as reservas ao longo do traçado; sem posição levantada das folgas, o ponto pode se deslocar.</small>
        <label><input type="checkbox" checked={confirmed} disabled={!configured} onChange={e => { if (e.target.checked) setConfirmed(true); else invalidate(); }} />
          Confirmo o sentido, o zero, o comprimento e a projeção proporcional no mapa
        </label>
      </div>
      <div className="inv-stack" aria-label="Eventos do traço">
        {file.trace.events.slice(page * pageSize, (page + 1) * pageSize).map((row, i) => {
          const index = page * pageSize + i;
          const point = confirmed && configured && route && direction && row.code[1] !== 'O'
            ? estimateSorPoint(route, row.distance, startM, lengthM, direction) : null;
          return <article className="inv-record inv-stack" key={index}>
            <strong>Evento {row.number} · {meters.format(row.distance)} m</strong>
            <small>{eventLabel(row.code)} ({row.code}) · Perda {decibels.format(row.loss)} dB · Atenuação anterior {decibels.format(row.slope)} dB/km
              {row.reflectance !== 0 && ` · Refletância ${decibels.format(row.reflectance)} dB`}</small>
            {row.comment && <small>{row.comment.slice(0, 160)}</small>}
            {point && <button type="button" className="inv-secondary" onClick={() => { onLocate(point); setSelectedEvent(index); }}>
              Localizar evento {row.number} no mapa
            </button>}
            {confirmed && configured && !point && <small>Evento fora do trecho calibrado ou da faixa medida.</small>}
            {point && selectedEvent === index && <small role="status">Ponto estimado · {point[1].toFixed(6)}, {point[0].toFixed(6)}</small>}
          </article>;
        })}
        {file.trace.events.length > pageSize && <div className="inv-actions">
          <button className="inv-secondary" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Eventos anteriores</button>
          <span>Página {page + 1} de {Math.ceil(file.trace.events.length / pageSize)}</span>
          <button className="inv-secondary" type="button" disabled={(page + 1) * pageSize >= file.trace.events.length} onClick={() => setPage(page + 1)}>Mais eventos</button>
        </div>}
      </div>
    </>}
  </section>;
}
