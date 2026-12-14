import { useEffect, useMemo, useState } from 'react';
import type { Inventory, Asset, OnuRxSample, Port } from './inventory';
import { compareOnuRx, OPTICAL_SHORTFALL_REFERENCE_DB, propagateOptical, type OpticalLevel } from './opticalPropagation';
import { sampleTime } from "./monitoring";
import { PreventiveHistory } from "./PreventiveOptics";

const fmt = (value: number) => value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const opticalDbm = (level?: OpticalLevel) => level?.dbm == null ? '—' : `${fmt(level.dbm)} dBm`;

export function FiberPower({ data, fiberId }: { data: Inventory; fiberId: number }) {
  const graph = useMemo(() => propagateOptical(data), [data]);
  const result = graph.fiberLevels.get(fiberId);
  const source = data.ports.find(port => port.id === result?.input.sourceId);
  const olt = data.assets.find(asset => asset.id === source?.asset_id);
  return <section className="optical-power-card" aria-label="Potência estimada da fibra">
    <h3>Potência estimada · GPON 1490 nm</h3>
    {!result ? <p>Sem caminho óptico GPON válido até esta fibra. Não é indicação de falha.</p> : <>
      <p>{olt?.code} · {source?.label} {result.input.txDbm === null ? '· Cadastre o TX da PON para calcular dBm.' : `· TX ${fmt(result.input.txDbm)} dBm`}</p>
      <dl><div><dt>Entrada (montante)</dt><dd>{opticalDbm(result.input)}</dd></div>
        <div><dt>Saída (jusante)</dt><dd>{opticalDbm(result.output)}</dd></div>
        <div><dt>Perda do trecho</dt><dd>{fmt(result.lossDb)} dB</dd></div>
        <div><dt>Perda acumulada na saída</dt><dd>{fmt(result.output.lossDb)} dB</dd></div>
        <div><dt>Distância acumulada</dt><dd>{fmt(result.output.distanceM / 1000)} km</dd></div></dl>
      {result.output.usesDefaults && <small>Inclui parâmetros de referência ou distância pelo traçado.</small>}
    </>}
    <small>Estimativa de engenharia; não é medição de sinal nem estado online.</small>
  </section>;
}

export function EnclosurePower({ data, box }: { data: Inventory; box: Asset }) {
  const graph = useMemo(() => propagateOptical(data), [data]);
  const allPorts = new Map(data.ports.map(port => [port.id, port]));
  const allAssets = new Map(data.assets.map(asset => [asset.id, asset]));
  const mounted = data.assets.filter(asset => asset.id === box.id || (asset.mount_id === box.id && asset.kind === 'splitter'));
  const assetMap = new Map(mounted.map(asset => [asset.id, asset]));
  const ports = data.ports.filter(port => assetMap.has(port.asset_id) && port.kind !== 'ethernet');
  const rows = ports.filter(port => port.direction !== null)
    .sort((a, b) => a.asset_id - b.asset_id || (a.direction === b.direction ? a.label.localeCompare(b.label, 'pt-BR', { numeric: true }) : a.direction === 'in' ? -1 : 1));
  const populated = rows.filter(port => graph.levels.has(port.id)).length;
  return <section className="optical-power-card" aria-label="Potência estimada da caixa">
    <h3>Potência óptica estimada · GPON 1490 nm</h3>
    <p>{populated} de {rows.length} portas com caminho documentado até a PON. Entradas e saídas calculadas separadamente.</p>
    {rows.length > 0 && <div className="optical-power-scroll"><table>
      <thead><tr><th>Equipamento / porta</th><th>Sentido</th><th>Potência</th><th>Perda acumulada</th><th>Origem</th></tr></thead>
      <tbody>{rows.map(port => {
        const level = graph.levels.get(port.id);
        const source = level && allPorts.get(level.sourceId);
        const olt = source && allAssets.get(source.asset_id);
        return <tr key={port.id} data-power-port={port.id}>
          <th scope="row">{assetMap.get(port.asset_id)?.code} · {port.label}</th>
          <td>{port.direction === 'in' ? 'Entrada' : 'Saída'}</td>
          <td>{opticalDbm(level)}{level && level.txDbm === null && <small> (TX não cadastrado)</small>}</td>
          <td>{level ? `${fmt(level.lossDb)} dB${level.usesDefaults ? '*' : ''}` : 'Sem caminho GPON válido'}</td>
          <td>{source && olt ? `${olt.code} · ${source.label}` : '—'}</td>
        </tr>;
      })}</tbody>
    </table></div>}
    <small>* Parâmetros de referência / traçado. Estimativas downstream, não leituras reais. Salve as fusões e preencha o TX da PON.</small>
  </section>;
}

// A PON can feed many boxes; use the actual inbound graph edges rather
// than geographical proximity or the highest signal among internal ports.
export function PonPowerOverview({ data, portId }: { data: Inventory; portId: number }) {
  const rows = useMemo(() => {
    const graph = propagateOptical(data);
    const assets = new Map(data.assets.map(asset => [asset.id, asset]));
    const ports = new Map(data.ports.map(port => [port.id, port]));
    const boxFor = (port: ReturnType<typeof ports.get>) => {
      const asset = port && assets.get(port.asset_id);
      const parent = asset?.mount_id != null ? assets.get(asset.mount_id) : undefined;
      return asset?.kind === 'cto' ? asset : parent?.kind === 'cto' ? parent : undefined;
    };
    return data.links.flatMap(link => {
      const to = ports.get(link.downstream_port_id);
      const box = boxFor(to), from = boxFor(ports.get(link.upstream_port_id));
      const level = graph.levels.get(link.downstream_port_id);
      return box && box.id !== from?.id && level?.sourceId === portId && to
        ? [{ box, to, level }] : [];
    }).sort((a, b) => a.box.code.localeCompare(b.box.code, 'pt-BR', { numeric: true }) || a.to.label.localeCompare(b.to.label));
  }, [data, portId]);
  return <section className="optical-power-card" aria-label="CTOs alimentadas pela PON">
    <h3>CTOs alimentadas pela PON</h3>
    <p>{new Set(rows.map(row => row.box.id)).size} CTOs com entrada rastreável · GPON 1490 nm</p>
    {!rows.length ? <p>Nenhuma entrada de CTO com caminho GPON válido documentado.</p> :
      <div className="optical-power-scroll"><table><thead><tr><th>CTO / entrada</th><th>Entrada estimada</th><th>Perda acumulada</th></tr></thead>
        <tbody>{rows.map(({ box, to, level }) => <tr key={to.id}><th scope="row">{box.code} · {to.label}</th><td>{opticalDbm(level)}
          {level.txDbm === null && <small> (TX não cadastrado)</small>}</td><td>{fmt(level.lossDb)} dB{level.usesDefaults ? '*' : ''}</td></tr>)}</tbody>
      </table></div>}
    <small>* Inclui valores de referência / traçado. Não é leitura de campo; somente os caminhos cadastrados são considerados.</small>
  </section>;
}

export function OnuPowerComparison({ data, port, sample, onRefresh, refreshing }: {
  data: Inventory; port: Port; sample?: OnuRxSample | null; onRefresh: () => void; refreshing: boolean;
}) {
  const level = useMemo(() => propagateOptical(data).levels.get(port.id), [data, port.id]);
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    setNow(Date.now() / 1000);
    if (sample?.quality !== 'fresh' || !Number.isFinite(sample.expires_at)) return;
    const wait = Math.max(0, sample.expires_at! * 1000 - Date.now());
    const timer = window.setTimeout(() => setNow(Date.now() / 1000), wait + 25);
    return () => window.clearTimeout(timer);
  }, [sample]);
  const result = compareOnuRx(level, sample, port.min_rx_dbm, now);
  const pon = data.ports.find(row => row.id === level?.sourceId);
  const olt = data.assets.find(row => row.id === pon?.asset_id);
  return <><section className="optical-power-card" aria-label="Comparação RX da ONU">
    <h3>Recepção na ONU · GPON 1490 nm</h3>
    <p>{olt && pon ? `${olt.code} · ${pon.label} → ${port.label}` : 'Sem caminho GPON válido documentado até esta entrada.'}</p>
    <dl>
      <div><dt>RX estimado na ONU</dt><dd>{opticalDbm(level)}</dd></div>
      <div><dt>{sample?.mode === 'demo' ? 'RX simulado' : 'RX medido'}</dt>
        <dd>{typeof result.dbm === 'number' ? `${fmt(result.dbm)} dBm` : 'Indisponível'}</dd></div>
      <div><dt>Medido menos estimado</dt><dd>{result.quality === 'fresh' && result.difference !== null
        ? `${fmt(result.difference)} dB` : '—'}</dd></div>
    </dl>
    {level?.txDbm === null && <p>Cadastre o TX da PON para calcular a estimativa.</p>}
    {level?.usesDefaults && <p>O cálculo inclui perdas de referência ou distância pelo traçado.</p>}
    {result.quality !== 'unavailable' && <p>{sample?.host} · {sampleTime(sample?.sample_at ?? null)}{sample?.item_key && <> · <code>{sample.item_key}</code></>}</p>}
    {result.quality === 'unavailable' && <p>Sem leitura RX em dBm válida para esta entrada. Confira o vínculo e o item Zabbix da ONU ou o mapeamento revisado via OLT.</p>}
    {result.quality === 'stale' && <p>Leitura desatualizada ou coleta interrompida. Não usada para avaliação.</p>}
    {result.quality === 'mismatch' && <p>A PON da leitura não corresponde ao caminho calculado. Confira a correlação antes de comparar.</p>}
    {sample?.mode === 'demo' && <p>Dados simulados. Nenhum aviso operacional é emitido.</p>}
    {sample?.mode === 'live' && result.quality === 'fresh' && result.shortfall &&
      <p role="status">Atenção: RX medido pelo menos {OPTICAL_SHORTFALL_REFERENCE_DB} dB abaixo da estimativa. Confira a topologia e meça em campo.</p>}
    {sample?.mode === 'live' && result.quality === 'fresh' && result.belowMinimum &&
      <p role="status">Atenção: RX medido abaixo do mínimo de {fmt(port.min_rx_dbm!)} dBm cadastrado para esta porta.</p>}
    <small>A diferença é uma referência de engenharia. Uma amostra não confirma tendência, rompimento nem o estado da porta.</small>
    <button className="inv-secondary" type="button" disabled={refreshing} onClick={onRefresh}>Atualizar leitura RX</button>
  </section><PreventiveHistory port={port.id} estimate={level?.dbm} estimatePon={level?.sourceId} /></>;
}
