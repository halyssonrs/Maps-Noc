import { useState } from 'react';
import { Crosshair } from 'lucide-react';
import { incidentGeography } from './incidentGeography';
import { formatDistance } from './geography';
import type { CableRecord, Inventory } from './inventory';
import type { Localization, Snapshot } from './noc';

const outcomeLabels: Record<Localization['outcome'], string> = {
  candidate: 'Trecho candidato',
  ambiguous: 'Mais de um trecho possível',
  insufficient_data: 'Dados insuficientes',
  isolated: 'Queda isolada',
  upstream_or_power: 'Verificar OLT, PON ou energia',
  no_common_segment: 'Nenhum trecho comum confirmado',
  no_event: 'Sem queda observada',
};
const evidenceLabels: Record<string, string> = {
  confirmed_stops_in_window: 'ONUs com encerramento PPPoE na mesma janela',
  online_after_last_stop_with_complete_path: 'ONUs online usadas na comparação',
  candidate_segments_after_online_comparison: 'Cabos candidatos após comparar os caminhos',
  affected_paths_missing_or_conflicting: 'Caminhos ausentes ou conflitantes',
  affected_paths_have_no_common_cable: 'Os caminhos afetados não têm um cabo em comum',
  observations_without_current_stops: 'ONUs com sessão online na leitura',
  los: 'Perda de sinal (LOS) configurada no Zabbix',
  olt_down: 'OLT indisponível no Zabbix',
  pon_down: 'Porta PON indisponível no Zabbix',
  pon_partial: 'PON parcialmente afetada no Zabbix',
  power_loss: 'Sinal configurado de falta de energia',
};

export function IncidentLocations({ report, rows, cables, inventory, ports, olts, onLocate }: {
  report: Snapshot['localization']; rows: Localization[]; cables: CableRecord[]; inventory: Inventory | null;
  ports: Snapshot['ports']; olts: Snapshot['olts']; onLocate: (ponId: number) => void;
}) {
  const byCable = new Map(cables.map(cable => [cable.id, cable]));
  const [limit, setLimit] = useState(12);
  const weight = (row: Localization) => row.candidates.length ? 0 : row.outcome === 'upstream_or_power' ? 1 : 2;
  const readable = rows.filter(row => row.outcome !== 'no_event').sort((a, b) => weight(a) - weight(b));
  return <section className="inv-stack" aria-label="Localização de falhas">
    <h3>Localização de falhas</h3>
    <p className="inv-muted">Usa o PPPoE e as coordenadas para comparar CTOs sem mostrar assinantes no mapa. O trecho é uma hipótese, não uma confirmação de rompimento.</p>
    {report?.mode === 'demo' && <p className="inv-muted">Dados de demonstração</p>}
    {report?.quality === 'mixed' && <p className="inv-muted">Fontes de teste e fontes reais não são combinadas.</p>}
    {report?.quality === 'disabled' && <p className="inv-muted">Accounting RADIUS desativado.</p>}
    {(!report || report.quality === 'unavailable') && <p className="inv-muted">Dados insuficientes para localizar.</p>}
    {report?.quality === 'ok' && !readable.length && <p className="inv-muted">Nenhuma queda em análise neste recorte.</p>}
    {(report?.unmapped_service_count ?? 0) > 0 && <p className="inv-muted">{report!.unmapped_service_count} serviço(s) sem vínculo completo com uma PON na coleta.</p>}
    {readable.slice(0, limit).map(row => {
      const pon = ports.find(port => port.id === row.pon_id);
      const olt = olts.find(asset => asset.id === row.olt_id);
      const hasGeometry = row.candidates.some(candidate => byCable.has(candidate.cable_id));
      const impact = row.impact?.active ? row.impact : undefined;
      const geo = incidentGeography(inventory, row);
      const ctoCodes = new Set(row.affected_cto_ids);
      const affectedBoxes = (inventory?.assets ?? []).filter(asset => asset.kind === 'cto' && ctoCodes.has(asset.id));
      return <article className="inv-record incident-location" key={row.pon_id} data-outcome={row.outcome}>
        <strong>{impact ? (impact.kind === 'pon_down' ? 'PON indisponível' : 'PON parcialmente afetada') : outcomeLabels[row.outcome]} · {olt?.code ?? 'OLT'} / {pon?.label ?? 'PON'}</strong>
        {impact && <div className="inv-stack">
          <strong>{impact.radius_available ? `${impact.offline} de ${impact.total} clientes vinculados offline observados` :
            `RADIUS indisponível · ${impact.total} clientes vinculados · offline não confirmado`}</strong>
          {impact.radius_available && <small>{impact.online} online · {impact.unknown} sem evidência recente</small>}
          <small>{row.candidates.length ? 'Causa óptica possível, não confirmada.' : 'Causa não confirmada.'}</small>
          {impact.location_quality === 'unavailable' && <small>Consulta de coordenadas indisponível; CTOs baseadas na topologia cadastrada.</small>}
          {impact.ctos.length > 0 && <details><summary>Impacto por CTO</summary><ul>{impact.ctos.slice(0, 50).map(box =>
            <li key={box.id}>{inventory?.assets.find(asset => asset.id === box.id)?.code ?? `CTO #${box.id}`}: {box.status === 'potential' ? 'impacto possível · ' : ''}
              {impact.radius_available ? `${box.offline} offline / ${box.online} online / ${box.unknown} sem evidência` : 'RADIUS indisponível'}
              {box.located > 0 && box.max_distance_m !== null && ` · ${box.located} coordenada(s) disponíveis na origem · até ${formatDistance(box.max_distance_m)} em linha reta`}</li>)}</ul></details>}
        </div>}
        {!impact && <small>{row.affected_onu_ids.length} ONU(s) · {row.affected_cto_ids.length} CTO(s)
          {row.confidence !== 'none' ? ` · Confiança ${row.confidence === 'medium' ? 'média' : 'baixa'}` : ''}</small>}
        {affectedBoxes.length > 0 && <p><strong>{impact ? 'CTOs impactadas ou possivelmente afetadas:' : 'CTOs com ONUs afetadas:'}</strong> {affectedBoxes.slice(0, 12).map(box => box.code).join(' · ')}
          {affectedBoxes.length > 12 && ` · +${affectedBoxes.length - 12}`}</p>}
        {row.candidates.length > 0 && <ul>{row.candidates.map(candidate => <li key={candidate.cable_id}>
          {byCable.get(candidate.cable_id)?.code ?? `Cabo #${candidate.cable_id}`}
          {candidate.scope === 'fiber' ? ` · falha parcial, ${candidate.fiber_ids.length} fibra(s) candidata(s)` : ''}
        </li>)}</ul>}
        {!impact && (geo.affectedCtos > 0 || geo.comparisonCtos > 0 || geo.candidateMeters > 0) && <div className="inv-stack">
          <small>Contexto geográfico · {geo.affectedCustomers} cliente(s) vinculado(s) às ONUs afetadas · {geo.comparisonCustomers} vinculado(s) às ONUs online da comparação</small>
          <small>{geo.affectedCtos} CTO(s) com ONUs afetadas · {geo.comparisonCtos} CTO(s) apenas de comparação</small>
          {geo.candidateMeters > 0 && <small>Extensão cartográfica dos trechos candidatos: {formatDistance(geo.candidateMeters)}</small>}
          {geo.ctos.length > 0 && <details><summary>Comparação por CTO</summary><ul>
            {geo.ctos.slice(0, 50).map(cto => <li key={cto.code}>{cto.code}: {cto.affected} afetados / {cto.comparison} comparação ·
              maior distância cliente–CTO em linha reta: {formatDistance(cto.maximumDistance)}</li>)}
            {geo.ctos.length > 50 && <li>Mais {geo.ctos.length - 50} CTOs na comparação.</li>}
          </ul></details>}
          <small className="inv-muted">As posições ajudam a orientar a equipe, não definem o ponto de corte. A distância em linha reta não é a metragem da fibra.</small>
        </div>}
        {(hasGeometry || geo.features.length > 0) && <button type="button" className="inv-secondary" onClick={() => onLocate(row.pon_id)}>
          <Crosshair size={15} /> {hasGeometry ? 'Ver trechos no mapa' : 'Ver CTOs afetadas'}
        </button>}
        {row.evidence.length > 0 && <details><summary>Ver evidências</summary><ul>{row.evidence.map(item =>
          <li key={item.kind}>{item.source} · {evidenceLabels[item.kind] ?? 'Amostra'} ({item.count})</li>)}</ul></details>}
      </article>;
    })}
    {readable.length > limit && <button type="button" className="inv-secondary" onClick={() => setLimit(value => value + 12)}>
      Ver mais resultados
    </button>}
  </section>;
}
