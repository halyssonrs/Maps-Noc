import { useState } from 'react';
import type { FeatureCollection } from 'geojson';
import { type indexCableTrace, type TraceDirection } from './cableTrace';

export function ManualTraceOtdr({ index, origins, onMap }: {
  index: ReturnType<typeof indexCableTrace>; origins: number[]; onMap: (features: FeatureCollection) => void;
}) {
  const [origin, setOrigin] = useState('');
  const [direction, setDirection] = useState<TraceDirection | ''>('');
  const [distance, setDistance] = useState('');
  const result = origin && direction && distance.trim()
    ? index.measureSegment(Number(origin), direction, Number(distance)) : undefined;
  return <details>
    <summary>Investigar distância de OTDR</summary>
    <p>Use a distância em metros a partir da porta escolhida, descontada a bobina de lançamento. A busca soma as metragens físicas e as reservas registradas. O resultado é um trecho provável, não um rompimento confirmado.</p>
    <label>Origem da medição<select value={origin} onChange={e => setOrigin(e.target.value)}>
      <option value="">Selecione a porta de origem</option>
      {[...new Set(origins)].map(id => <option key={id} value={id}>{index.description(index.ports.get(id))}</option>)}
    </select></label>
    <label>Sentido da medição<select value={direction} onChange={e => setDirection(e.target.value as TraceDirection | '')}>
      <option value="">Selecione o sentido</option><option value="upstream">Montante (em direção à OLT)</option>
      <option value="downstream">Jusante (em direção à distribuição)</option>
    </select></label>
    <label>Distância OTDR (m)<input type="number" value={distance} onChange={e => setDistance(e.target.value)} min="0" step="any" /></label>
    {result?.error && <p role="status">{result.error}</p>}
    {result?.cable && <p role="status">Trecho provável: {result.cable.code} · {result.offset.toLocaleString('pt-BR')} m desde a entrada do trecho no sentido selecionado.</p>}
    {result?.cable && <button type="button" className="inv-secondary" onClick={() => {
      const cable = result.cable;
      onMap({ type:'FeatureCollection', features:[{ type:'Feature', geometry:cable.geometry,
        properties:{kind:'trace', cable:cable.code, capacity_outline:true, trace_capacity_color:index.colorFor(cable), trace_seed:true, trace_scope:'Trecho provável pelo OTDR'} }] });
    }}>Mostrar trecho provável no mapa</button>}
  </details>;
}
