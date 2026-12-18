import { useEffect, useMemo, useState } from 'react';
import type { Inventory } from './inventory';
import { requestPortDetail, type PortDetail } from './inventory';
import { opticalDbm } from './OpticalPowerPanel';
import { cableEndpoint } from './cabling';
import { compareOnuRx, propagateOptical, type OpticalPathComponent } from './opticalPropagation';
import { sampleTime } from './monitoring';

const labels: Record<OpticalPathComponent['component'], string> = {
  fiber: 'Fibra', connector: 'Conector / jumper', fusion: 'Fusão', splitter: 'Splitter', passage: 'Passagem sem corte',
};
const lossDb = (value: number) => value.toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' dB';
const readDbm = (value: number) => value.toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' dBm';

export function opticalPathLosses(graph: ReturnType<typeof propagateOptical>, destination: number) {
  const components: OpticalPathComponent[] = [];
  const seen = new Set<number>();
  let next = graph.components.get(destination);
  while (next && !seen.has(next.edgeId)) {
    components.push(next);
    seen.add(next.edgeId);
    next = graph.components.get(next.fromId);
  }
  return components.reverse();
}

export function RouteOpticalPower({ data, seedPortId, portIds, edgeIds }: {
  data: Inventory; seedPortId: number; portIds: readonly number[]; edgeIds: readonly number[];
}) {
  const graph = useMemo(() => propagateOptical(data), [data]);
  const ports = useMemo(() => new Map(data.ports.map(port => [port.id, port])), [data.ports]);
  const assets = useMemo(() => new Map(data.assets.map(asset => [asset.id, asset])), [data.assets]);
  const [selectedId, setSelectedId] = useState(seedPortId);
  const choices = [...new Set([seedPortId, ...portIds])].filter(id => {
    const port = ports.get(id);
    return port && cableEndpoint(port).medium === 'optical';
  });
  const id = choices.includes(selectedId) ? selectedId : seedPortId;
  const port = ports.get(id);
  const canReadRx = port?.kind === 'optical' && port.direction === 'in' && assets.get(port.asset_id)?.kind === 'ont';
  const describe = (portId: number) => {
    const p = ports.get(portId);
    return p ? `${assets.get(p.asset_id)?.code ?? 'Equipamento não encontrado'} · ${p.label}` : 'Porta não encontrada';
  };
  const level = graph.levels.get(id);
  const components = opticalPathLosses(graph, id);
  const pendingFailures = useMemo(() => {
    const links = new Map(data.links.map(link => [link.id, link]));
    return [...new Set(edgeIds)].flatMap(edgeId => {
      const reason = graph.problems.get(edgeId), link = links.get(edgeId);
      return reason && link ? [{ id: edgeId, reason, at: link.downstream_port_id }] : [];
    });
  }, [edgeIds, data.links, graph]);
  const [reading, setReading] = useState<{ portId: number; detail?: PortDetail; error?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!canReadRx) return;
    let cancelled = false;
    requestPortDetail(id).then(detail => {
      if (!cancelled && detail.port.id === id) setReading({ portId:id, detail });
    }).catch(() => { if (!cancelled) setReading({ portId:id, error:true }); });
    return () => { cancelled = true; };
  }, [id, canReadRx, attempt]);
  const current = reading?.portId === id ? reading : undefined;
  const detail = current?.detail;
  const sample = detail?.onu_rx;
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    setNow(Date.now() / 1000);
    const expires = sample?.expires_at ?? 0;
    if (!Number.isFinite(expires)) return;
    const wait = (expires - Date.now() / 1000) * 1000;
    if (wait <= 0 || wait > 2_147_000_000) return;
    const timer = window.setTimeout(() => setNow(Date.now() / 1000), wait + 25);
    return () => window.clearTimeout(timer);
  }, [sample]);
  // CompareOnuRx validates provenance, power range and timestamp. Only a
  // compatible fresh sample is suitable for calculating a difference.
  const checked = port && compareOnuRx(level, sample, port.min_rx_dbm, now);
  const mismatched = checked?.quality === 'mismatch' || (sample?.origin === 'olt' &&
    checked?.quality === 'stale' && (!level || sample.pon_port_id !== level.sourceId));
  const measured = checked && !mismatched && typeof checked.dbm === 'number' ? checked.dbm : null;
  const mode = measured !== null ? sample?.mode : undefined;
  return <section className="optical-power-card" aria-label="Potência no caminho selecionado">
    <h4>Potência no caminho selecionado</h4>
    <label>Ponto de avaliação<select value={id} onChange={event => setSelectedId(Number(event.target.value))}>
      {choices.map(portId => <option key={portId} value={portId}>{describe(portId)}</option>)}
    </select></label>
    <dl>
      <div><dt>Potência estimada</dt><dd><span>{opticalDbm(level)}</span> <small>GPON · 1490 nm</small></dd></div>
      <div><dt>{mode === 'demo' ? 'Potência simulada (não é medição)' : 'Potência medida (RX)'}</dt>
        <dd>{measured !== null ? readDbm(measured) : !current && canReadRx ? 'Consultando…' : 'Indisponível'}</dd></div>
      {level && <div><dt>Perda acumulada</dt><dd>{lossDb(level.lossDb)}</dd></div>}
    </dl>
    {level && <p>Origem do cálculo: {describe(level.sourceId)}.</p>}
    {!level && <p>Sem estimativa: confira a continuidade até uma PON GPON e os dados das ligações. Uma lacuna de cadastro não confirma rompimento.</p>}
    {level?.txDbm === null && <p>Falta cadastrar o TX da PON. As perdas do caminho ainda podem ser consultadas.</p>}
    {measured !== null && <p>{mode === 'demo' ? 'Fonte simulada' : 'Fonte: Zabbix'} · {sample?.origin === 'olt' ? 'Coletado pela OLT' : 'Coletado na ONU'}
      {sample?.host ? ` · ${sample.host}` : ''} · {sampleTime(sample?.sample_at ?? null)}</p>}
    {checked?.quality === 'stale' && !mismatched && <p>Leitura histórica ou vencida; não usada para avaliar a potência atual.</p>}
    {mismatched && <p>Leitura coletada por uma PON sem correspondência confirmada com o caminho; não usada na comparação.</p>}
    {current?.error && <p>Não foi possível consultar a medição desta porta.</p>}
    {!canReadRx && <p>A leitura RX verificada está disponível apenas em entradas de ONU monitoradas. Valores configurados não são medições.</p>}
    {current?.detail && checked?.quality === 'unavailable' && <p>Nenhuma leitura RX válida para este ponto. Valores configurados não são medições.</p>}
    {components.length > 0 && <details><summary>Perdas por componente ({components.length})</summary>
      <div className="optical-power-scroll"><table>
        <thead><tr><th>Componente</th><th>Ligação</th><th>Perda</th><th>Parâmetro / referência</th></tr></thead>
        <tbody>{components.map(component => <tr key={component.edgeId}>
          <th scope="row">{labels[component.component]}</th>
          <td>{describe(component.fromId)} → {describe(component.toId)}</td>
          <td>{lossDb(component.db)}</td>
          <td>{component.pending?.length ? component.pending.join(' ') : 'Dados cadastrados'}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
    {pendingFailures.length > 0 && <details><summary>Ligações sem dados suficientes ({pendingFailures.length})</summary>
      <ul>{pendingFailures.map(item => <li key={item.id}>{describe(item.at)}: {item.reason}</li>)}</ul>
    </details>}
    <button className="inv-secondary" type="button" disabled={!canReadRx || !current}
      onClick={() => { setReading(undefined); setAttempt(previous => previous + 1); }}>Atualizar medição do ponto</button>
  </section>;
}
