import { useMemo, useState } from 'react';
import type { Coordinate } from './data';
import type { Inventory } from './inventory';
import { indexCapacity } from './capacityPlanning';

const format = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const number = (input: string, max: number, min = 0, integer = false) => {
  const value = input.trim() === '' ? NaN : Number(input);
  return Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isSafeInteger(value)) ? value : null;
};
const pick = <T extends { id: number }>(items: T[], id: string) => items.find(item => String(item.id) === id);
const label = (x: { code: string; name: string }) => x.code === x.name ? x.code : x.code + ' · ' + x.name;
const compact = (values: string[]) => values.slice(0, 100).join(' · ') + (values.length > 100 ? ' · +' + (values.length - 100) : '');

function Resource({ title, items, value, placeholder, disabled, onChange }: {
  title: string; items: { id: number; label: string }[]; value?: number; placeholder: string;
  disabled?: boolean; onChange: (id: string) => void;
}) {
  return <label>{title}<select value={value ?? ''} disabled={disabled} onChange={event => onChange(event.target.value)}>
    <option value="">{placeholder}</option>
    {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
  </select></label>;
}

function Numeric({ title, value, max, min = 0, step = 1, onChange }: {
  title: string; value: string; max: number; min?: number; step?: number | 'any'; onChange: (value: string) => void;
}) {
  return <label>{title}<input type="number" min={min} max={max} step={step} value={value}
    onChange={event => onChange(event.target.value)} /></label>;
}

export function CapacityPlanner({ inventory, onLocate }: {
  inventory: Inventory | null;
  onLocate?: (point: Coordinate) => void;
}) {
  const [siteId, setSite] = useState('');
  const [oltId, setOlt] = useState('');
  const [ponId, setPon] = useState('');
  const [ctoId, setCto] = useState('');
  const [cableId, setCable] = useState('');
  const [backboneId, setBackbone] = useState('');
  const [customers, setCustomers] = useState('');
  const [ponLimit, setPonLimit] = useState('');
  const [newFibers, setNewFibers] = useState('');
  const [currentMbps, setCurrentMbps] = useState('');
  const [peakRate, setPeakRate] = useState('');
  const ix = useMemo(() => inventory ? indexCapacity(inventory) : null, [inventory]);
  if (!inventory || !ix) return <p role="status">Aguardando inventário para planejar a ampliação.</p>;

  const site = pick(inventory.sites, siteId);
  const olts = inventory.assets.filter(a => a.kind === 'olt' && (!site || a.site_id === site.id));
  const olt = pick(olts, oltId);
  const pons = olt ? (ix.portsByAsset.get(olt.id) ?? []).filter(p => p.kind === 'pon' && p.direction === 'out' && p.editor_fiber_id == null) : [];
  const pon = pick(pons, ponId);
  const localSite = site?.id ?? olt?.site_id;
  const routeCables = pon ? ix.cablesByPon.get(pon.id) : undefined;
  const cables = inventory.cables.filter(c => (localSite == null && !pon) || routeCables?.has(c.id)
      || (localSite != null && ix.hasCableAtSite(c, localSite)));
  const ctos = inventory.assets.filter(a => a.kind === 'cto' && (localSite == null || a.site_id === localSite
    || (pon && ix.ctoInventory(a, pon.id).roots.has(pon.id))));
  const cto = pick(ctos, ctoId);
  const cable = pick(cables, cableId);
  const backbone = pick(inventory.backbone, backboneId);
  const cableFibers = cable ? ix.fibersByCable.get(cable.id) ?? [] : [];
  const freeFibers = cableFibers.filter(f => ix.fiberUse(f) === 'free');
  const blocked = cableFibers.reduce((count, fiber) => {
    count[ix.fiberUse(fiber)]++;
    return count;
  }, { free: 0, occupied: 0, reserved: 0, maintenance: 0, unknown: 0 });

  const ctoData = cto ? ix.ctoInventory(cto, pon?.id ?? null) : undefined;
  const linked = pon ? ix.activeClientsByPon.get(pon.id)?.size ?? 0 : 0;
  const openPon = pons.filter(ix.isUnlinkedPort);
  const unlinkedPopPorts = localSite == null ? [] : inventory.assets
    .filter(a => a.site_id === localSite && ['olt', 'switch', 'router', 'dio', 'odf', 'server'].includes(a.kind))
    .flatMap(a => (ix.portsByAsset.get(a.id) ?? []).filter(p => p.kind !== 'pon' && ix.isUnlinkedPort(p))
      .map(p => a.code + ' / ' + p.label));
  const added = number(customers, 100_000, 0, true);
  const limit = number(ponLimit, 100_000, 1, true);
  const fiberCount = number(newFibers, 144, 0, true);
  const current = number(currentMbps, 1_000_000_000);
  const rate = number(peakRate, 1_000_000_000);
  const wantBackbone = Boolean(backbone) && (currentMbps !== '' || peakRate !== '');
  const projectedMbps = wantBackbone && added !== null && current !== null && rate !== null ? current + rate * added : null;
  const backboneMbps = backbone && backbone.capacity_bps > 0 ? backbone.capacity_bps / 1_000_000 : null;
  const projectedPercent = projectedMbps !== null && backboneMbps !== null ? projectedMbps / backboneMbps * 100 : null;

  const total = added === null ? null : linked + added;
  const fibersOutOfBudget = fiberCount !== null && fiberCount > 0 &&
    (!cable || fiberCount > freeFibers.length
      || (cable.origin_asset_id == null && cable.origin_site_id == null)
      || (cable.destination_asset_id == null && cable.destination_site_id == null));
  const conflicts = [
    ...(ctoData?.slots != null && added != null && added > ctoData.slots ? ['Faltam ' + format(added - ctoData.slots) + ' saídas documentadas na CTO.'] : []),
    ...(total !== null && limit !== null && total > limit ? ['O total projetado ultrapassa o limite informado para esta PON.'] : []),
    ...(fibersOutOfBudget ? ['A quantidade planejada de fibras supera o saldo, ou o cabo e as duas pontas ainda não estão documentados.'] : []),
    ...(projectedPercent !== null && projectedPercent > 100 ? ['O tráfego simulado ultrapassa a capacidade nominal do backbone selecionado.'] : []),
  ];
  const incomplete = [
    ...(!pon || !cto || ctoData?.slots == null ? ['Selecione uma PON com alimentação documentada e uma CTO com capacidade declarada.'] : []),
    ...(added === null ? ['Informe quantos clientes novos deseja simular.'] : []),
    ...(ponLimit !== '' && limit === null ? ['O limite de clientes deve ser um inteiro positivo válido.'] : []),
    ...(newFibers !== '' && fiberCount === null ? ['Informe de 0 a 144 fibras no cenário.'] : []),
    ...(wantBackbone && projectedPercent === null ? ['Informe o tráfego atual e o acréscimo por cliente numa capacidade nominal conhecida.'] : []),
  ];

  return <section className="inv-stack" aria-label="Planejamento de ampliação">
    <h3>Planejamento de ampliação</h3>
    <p className="inv-muted">Simulação local. Nada é cadastrado ou reservado. Confirme a instalação, a licença da OLT, potência, contratos e ocupação física antes de ampliar.</p>
    {!inventory.assets.length && !inventory.cables.length && <p role="status">Não há ativos ou cabos cadastrados para inspecionar.</p>}
    <div className="inv-form inv-grid">
      <Resource title="POP" value={site?.id} placeholder="Todos" items={inventory.sites.map(s => ({ id: s.id, label: label(s) }))}
        onChange={id => { setSite(id); setOlt(''); setPon(''); setCto(''); setCable(''); setPonLimit(''); }} />
      <Resource title="OLT" value={olt?.id} placeholder="Escolha a OLT" items={olts.map(a => ({ id: a.id, label: label(a) }))}
        onChange={id => { setOlt(id); setPon(''); setCto(''); setCable(''); setPonLimit(''); }} />
      <Resource title="Porta PON" value={pon?.id} placeholder="Escolha a PON" items={pons} disabled={!olt}
        onChange={id => { setPon(id); setCto(''); setCable(''); setPonLimit(''); }} />
      <Resource title="CTO de destino" value={cto?.id} placeholder="Escolha a CTO" items={ctos.map(a => ({ id: a.id, label: label(a) }))} onChange={setCto} />
      <Resource title="Cabo para inspecionar" value={cable?.id} placeholder="Escolha o cabo" items={cables.map(c => ({ id: c.id, label: label(c) }))} onChange={setCable} />
      <Resource title="Backbone para comparar" value={backbone?.id} placeholder="Opcional" items={inventory.backbone.map(b => ({ id: b.id, label: b.code }))}
        onChange={id => { setBackbone(id); setCurrentMbps(''); setPeakRate(''); }} />
    </div>
    {olt && <article className="inv-record">
      <strong>{olt.code} · {openPon.length} PON(s) sem ligação cadastrada</strong>
      <small>{compact(openPon.map(p => p.label)) || 'Nenhuma porta no cadastro para conferir como ociosa.'}</small>
    </article>}
    {localSite != null && <details className="inv-record">
      <summary>{unlinkedPopPorts.length} porta(s) de rede ou DIO sem ligação externa registrada no POP</summary>
      <small>{compact(unlinkedPopPorts) || 'Nenhuma encontrada no recorte.'}</small>
      {!inventory.backbone_ports && <p className="inv-muted">API antiga: vínculos de backbone ainda não verificados. Atualize a API antes de usar esta lista em campo.</p>}
    </details>}
    {cable && <article className="inv-record">
      <strong>{cable.code} · {freeFibers.length} fibra(s) livres no cadastro</strong>
      <small>{blocked.occupied} ocupadas · {blocked.reserved} reservadas · {blocked.maintenance} em manutenção · {blocked.unknown} sem estado</small>
      {freeFibers.length > 0 && <small>Fibras livres: {compact(freeFibers.map(f => f.strand).sort((a, b) => a - b).map(String))}</small>}
      {pon && <small>{routeCables?.has(cable.id) ? 'Usado no caminho documentado da PON.' : 'Não consta no caminho documentado da PON. A seleção não liga cabo e CTO.'}</small>}
      {onLocate && cable.geometry.coordinates[0] && <button type="button" className="inv-secondary" onClick={() => onLocate(cable.geometry.coordinates[0])}>Ver início do cabo no mapa</button>}
    </article>}
    {cto && ctoData && <article className="inv-record">
      <strong>{cto.code} · {ctoData.slots === null ? 'Saldo de saídas não determinado' : ctoData.slots + ' saída(s) para conferir'}</strong>
      <small>Capacidade declarada: {ctoData.declared ?? 'não cadastrada'} · {ctoData.usable.length} saídas alimentadas sem ligação de saída registrada</small>
      {!ctoData.selectedFeed && <p className="inv-muted">Não há alimentação inequívoca documentada pela PON selecionada.</p>}
      {ctoData.usable.length > 0 && <small>Saídas: {compact(ctoData.usable.map(p => ix.assets.get(p.asset_id)?.code + ' / ' + p.label))}</small>}
      {onLocate && cto.geometry && <button type="button" className="inv-secondary" onClick={() => { if (cto.geometry) onLocate(cto.geometry.coordinates); }}>Ver CTO no mapa</button>}
    </article>}
    <div className="inv-form inv-grid">
      <Numeric title="Novos clientes projetados" max={100000} value={customers} onChange={setCustomers} />
      <Numeric title="Limite de clientes da PON informado (opcional)" min={1} max={100000} value={ponLimit} onChange={setPonLimit} />
      <Numeric title="Fibras a usar no cenário (opcional)" max={144} value={newFibers} onChange={setNewFibers} />
      {backbone && <>
        <Numeric title="Tráfego de referência no backbone (Mbps)" max={1_000_000_000} step="any" value={currentMbps} onChange={setCurrentMbps} />
        <Numeric title="Acréscimo simultâneo por novo cliente (Mbps)" max={1_000_000_000} step="any" value={peakRate} onChange={setPeakRate} />
      </>}
    </div>
    <article className="inv-record" aria-live="polite" aria-label="Resultado da ampliação">
      <strong>Resultado do cenário</strong>
      {pon && <p>{linked} cliente(s) distintos com serviço ativo vinculado ao trajeto cadastrado{total !== null && ' · ' + format(total) + ' após a ampliação'}.</p>}
      {pon && limit === null && <p className="inv-muted">Sem limite informado, a folga comercial ou licenciada da PON não foi avaliada.</p>}
      {backbone && backboneMbps != null && <p>Capacidade nominal de {backbone.code}: {format(backboneMbps)} Mbps{projectedPercent !== null && ' · ' + format(projectedPercent) + '% de utilização simulada'}. Não é telemetria.</p>}
      {backbone && backboneMbps == null && <p>Capacidade nominal do backbone não cadastrada.</p>}
      {fiberCount != null && fiberCount > 0 && cable && !fibersOutOfBudget && <p>Saldo apenas no cenário: {freeFibers.length - fiberCount} fibra(s) livres no cadastro. Nenhuma foi reservada.</p>}
      {conflicts.length > 0 && <ul>{conflicts.map(item => <li key={item}>{item}</li>)}</ul>}
      {incomplete.length > 0 && <ul>{incomplete.map(item => <li key={item}>{item}</li>)}</ul>}
      {incomplete.length === 0 && conflicts.length === 0 && <p>O cenário cabe nas saídas cadastradas e nos limites preenchidos. Não é autorização para ativação.</p>}
    </article>
  </section>;
}
