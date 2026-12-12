import { useMemo } from 'react';
import type { Inventory, Asset } from './inventory';
import { propagateOptical, type OpticalLevel } from './opticalPropagation';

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
