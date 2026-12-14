import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCircuits, other, outage, projection, reachable, reviewTopology, routeProgress, samePair,
  type Bundle, type Circuit, type Endpoint, type Failure, type Link,
} from './backboneScenario';
import { readScenario, scenarioFileLimit, writeScenario, type Direction } from './backboneScenarioFile';
import './backboneEngineering.css';

const gbps = (bps: number) => (bps / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const endpoint = (end?: Endpoint) => end ? `${end.site_code ?? 'Sem POP'} · ${end.asset_code}` : '—';
const directionLabels = { 'a-z': 'A → Z', 'z-a': 'Z → A' };
const physical = (link: Link) => `${link.code} · ${link.a.asset_code}:${link.a.port_label} ↔ ${link.z.asset_code}:${link.z.port_label}`;

function BackboneSketch({ nodes, before, post, roots, lost, route }: {
  nodes: Map<number, Endpoint>; before: Circuit[]; post: Circuit[]; roots: number[]; lost: number[]; route: string[];
}) {
  const ids = [...new Set(before.flatMap(line => [line.a, line.z]))];
  if (ids.length < 2 || ids.length > 24 || before.length > 70) return null;
  const coords = new Map(ids.map((id, index) => {
    const angle = 2 * Math.PI * index / ids.length - Math.PI / 2;
    return [id, { x: 180 + 130 * Math.cos(angle), y: 142 + 100 * Math.sin(angle) }];
  }));
  const surviving = new Map(post.map(circuit => [circuit.id, circuit]));
  const pairCount = new Map<string, number>();
  const index = new Map(ids.map((id, i) => [id, i + 1]));
  const root = new Set(roots), disconnected = new Set(lost), reroute = new Set(route);
  return <figure className="backbone-sketch">
    <svg role="img" aria-label="Diagrama esquemático dos equipamentos e circuitos de backbone" viewBox="0 0 360 280">
      {before.map(circuit => {
        const first = Math.min(circuit.a, circuit.z), second = Math.max(circuit.a, circuit.z);
        const a = coords.get(first)!, z = coords.get(second)!;
        const key = `${first}:${second}`;
        const occurrence = pairCount.get(key) ?? 0;
        pairCount.set(key, occurrence + 1);
        const delta = occurrence === 0 ? 0 : 12 * (occurrence % 2 ? 1 : -1) * Math.ceil(occurrence / 2);
        const scale = Math.hypot(z.x - a.x, z.y - a.y) || 1;
        const x = (a.x + z.x) / 2 - delta * (z.y - a.y) / scale;
        const y = (a.y + z.y) / 2 + delta * (z.x - a.x) / scale;
        const next = surviving.get(circuit.id);
        return <path key={circuit.id} d={`M ${a.x} ${a.y} Q ${x} ${y} ${z.x} ${z.y}`}
          data-state={!next ? 'lost' : reroute.has(circuit.id) ? 'route' : next.capacity < circuit.capacity ? 'reduced' : 'up'}
          strokeWidth={circuit.members.length > 1 ? 4 : 2} fill="none"><title>{circuit.label}</title></path>;
      })}
      {ids.map(id => {
        const c = coords.get(id)!;
        return <g key={id} data-state={disconnected.has(id) ? 'lost' : root.has(id) ? 'root' : 'up'}>
          <circle cx={c.x} cy={c.y} r={11} /><text x={c.x} y={c.y + 4} textAnchor="middle">{index.get(id)}</text>
          <title>{endpoint(nodes.get(id))}</title>
        </g>;
      })}
    </svg>
    <figcaption className="inv-muted">Esquema, sem posição geográfica. Verde: saída; vermelho tracejado: queda; laranja: capacidade reduzida; roxo: rota escolhida.</figcaption>
    <details><summary>Identificar os equipamentos do diagrama</summary>
      <ol>{ids.map(id => <li key={id}>{endpoint(nodes.get(id))}</li>)}</ol>
    </details>
  </figure>;
}

export function BackboneEngineering() {
  const [links, setLinks] = useState<Link[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [fileError, setFileError] = useState('');
  const importEpoch = useRef(0);
  const request = useRef<AbortController | null>(null);
  const [bundles, setBundles] = useState<Bundle[]>([]);
  const [disabled, setDisabled] = useState<number[]>([]);
  const [draftMembers, setDraftMembers] = useState<number[]>([]);
  const [draftName, setDraftName] = useState('');
  const [primary, setPrimary] = useState('');
  const [secondary, setSecondary] = useState('');
  const [failed, setFailed] = useState('');
  const [route, setRoute] = useState<string[]>([]);
  const [direction, setDirection] = useState<Direction>('a-z');
  const [baselines, setBaselines] = useState<Record<Direction, Record<string, string>>>({ 'a-z': {}, 'z-a': {} });
  const [demand, setDemand] = useState({ 'a-z': '', 'z-a': '' });

  useEffect(() => () => { request.current?.abort(); request.current = null; importEpoch.current++; }, []);
  function resetProjection() { setRoute([]); setDirection('a-z'); setBaselines({ 'a-z': {}, 'z-a': {} }); setDemand({ 'a-z': '', 'z-a': '' }); }
  function resetFailure() { setFailed(''); resetProjection(); }
  async function load() {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setPending(true);
    setError(''); setFileError(''); importEpoch.current++;
    setLinks(null);
    setBundles([]); setDisabled([]); setDraftMembers([]); setDraftName('');
    setPrimary(''); setSecondary(''); resetFailure();
    try {
      const response = await fetch('/api/v1/inventory/backbone-topology', { credentials: 'same-origin', signal: controller.signal });
      if (!response.ok) throw new Error();
      const data = await response.json() as { links: Link[] };
      if (!Array.isArray(data.links)) throw new Error();
      if (request.current === controller) setLinks(data.links);
    } catch {
      if (!controller.signal.aborted) setError('Não foi possível carregar as pontas cadastradas para o backbone.');
    } finally {
      if (request.current === controller) { request.current = null; setPending(false); }
    }
  }

  function download() {
    if (!links) return;
    const data = writeScenario(links, { bundles, disabled, primary, secondary, failed, route, direction, demand, baselines });
    const objectUrl = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = 'maps-noc-backbone-cenario.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  }

  async function importScenario(file: File) {
    if (!links) return;
    const epoch = ++importEpoch.current;
    setFileError('');
    try {
      if (file.size > scenarioFileLimit) throw new Error();
      const value = readScenario(await file.text(), links);
      if (epoch !== importEpoch.current) return;
      setBundles(value.bundles); setDisabled(value.disabled); setDraftMembers([]); setDraftName('');
      setPrimary(value.primary); setSecondary(value.secondary); setFailed(value.failed);
      setRoute(value.route); setDirection(value.direction); setDemand(value.demand); setBaselines(value.baselines);
    } catch {
      if (epoch === importEpoch.current) setFileError('Arquivo inválido, acima de 2 MiB ou incompatível com a topologia carregada. O cenário anterior foi preservado.');
    }
  }

  const review = useMemo(() => reviewTopology(links ?? []), [links]);
  const mask = useMemo(() => new Set(disabled), [disabled]);
  const before = useMemo(() => buildCircuits(review.usable, bundles, mask), [review, bundles, mask]);
  const nodes = useMemo(() => [...review.assets].sort(([, a], [, b]) => endpoint(a).localeCompare(endpoint(b), 'pt-BR')), [review]);
  const roots = [primary, secondary].filter(Boolean).map(Number);
  const selected = failed.startsWith('member:') ? Number(failed.slice(7)) : null;
  const circuit = before.find(link => link.id === failed || (selected !== null && link.members.some(member => member.id === selected)));
  const failure = useMemo<Failure | undefined>(() => circuit ? (selected === null ? { circuit: circuit.id } : { link: selected }) : undefined, [circuit, selected]);
  const after = useMemo(() => buildCircuits(review.usable, bundles, mask, failure), [review, bundles, mask, failure]);
  const impact = useMemo(() => circuit && (primary || secondary) ? outage(before, after, [primary, secondary].filter(Boolean).map(Number), review.assets) : null, [circuit, before, after, primary, secondary, review]);
  const alternate = useMemo(() => circuit ? reachable(after.filter(item => item.id !== circuit.id), [circuit.a]).has(circuit.z) : false, [after, circuit]);
  const residual = circuit && after.find(item => item.id === circuit.id);
  const progress = useMemo(() => circuit && routeProgress(after, circuit.a, circuit.z, route), [after, circuit, route]);
  const forecasts = progress && progress.complete ? projection(progress.links, baselines[direction], demand[direction]) : [];
  const overloaded = forecasts.some(row => row.utilization !== null && row.utilization > 100);
  const unknown = forecasts.some(row => row.utilization === null);
  const occupied = new Set(bundles.flatMap(bundle => bundle.members));
  const baseMember = review.usable.find(link => link.id === draftMembers[0]);
  const options = review.usable.filter(link => !occupied.has(link.id) && !draftMembers.includes(link.id) &&
    (!baseMember || (samePair(baseMember, link) && baseMember.capacity_bps === link.capacity_bps)));

  return <section aria-label="Engenharia de backbone" className="inv-stack backbone-engineering">
    <h3>Backbone e contingência</h3>
    <p className="inv-muted">Cenário local, sem alterações no inventário. Só liga equipamentos por portas registradas. Não configura LACP, altera equipamentos nem prevê a convergência de protocolos.</p>
    <button className="inv-secondary" type="button" disabled={pending} onClick={() => void load()}>
      {pending ? 'Carregando…' : links ? 'Recarregar enlaces e limpar cenário' : 'Carregar enlaces cadastrados'}
    </button>
    {error && <p className="inv-error" role="alert">{error}</p>}
    {links && !review.usable.length && <p role="status">Nenhum enlace com pontas e capacidade válidas para a simulação.</p>}
    {!!review.ambiguous.length && <details className="inv-record">
      <summary>{review.ambiguous.length} enlace(s) ambíguo(s) excluído(s)</summary>
      <p>Revise portas reaproveitadas, pontas no mesmo equipamento e capacidades inválidas.</p>
      <ul>{review.ambiguous.slice(0, 50).map(item => <li key={item.id}>{physical(item)}</li>)}</ul>
    </details>}
    {!!review.usable.length && <>
      <details className="inv-record inv-stack">
        <summary>Salvar ou recuperar cenário</summary>
        <p className="inv-muted">Arquivo local sem credenciais. A importação exige as mesmas portas, equipamentos, POPs e capacidades.</p>
        <button className="inv-secondary" type="button" onClick={download}>Baixar cenário JSON</button>
        <label>Importar cenário JSON<input type="file" accept=".json,application/json" onChange={event => {
          const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
          if (file) void importScenario(file);
        }} /></label>
        {fileError && <p className="inv-error" role="alert">{fileError}</p>}
      </details>
      <details className="inv-record inv-stack">
        <summary>Enlaces e disponibilidade no cenário · {review.usable.length}</summary>
        <p className="inv-muted">Marque indisponibilidades preexistentes. Os demais enlaces são tratados como caminhos físicos possíveis, inclusive reservas.</p>
        <label>Excluir enlace do cenário<select value="" onChange={event => {
          if (event.target.value) { setDisabled([...disabled, Number(event.target.value)]); resetFailure(); }
        }}><option value="">Selecione</option>{review.usable.filter(item => !mask.has(item.id)).map(item =>
          <option key={item.id} value={item.id}>{physical(item)} · {gbps(item.capacity_bps)} Gb/s</option>)}</select></label>
        {disabled.map(id => <button className="inv-secondary" key={id} type="button" onClick={() => {
          setDisabled(disabled.filter(item => item !== id)); resetFailure();
        }}>Reincluir {review.usable.find(item => item.id === id)?.code}</button>)}
      </details>
      <details className="inv-record inv-stack">
        <summary>Grupos LACP declarados · {bundles.length}</summary>
        <p className="inv-muted">Agrupe apenas membros que você conferiu na configuração real, nas mesmas unidades e com a mesma taxa. Enlaces paralelos não são agrupados automaticamente.</p>
        {bundles.map(bundle => <div className="inv-record" key={bundle.id}><strong>{bundle.label}</strong>
          <p>{bundle.members.map(id => review.usable.find(item => item.id === id)?.code).join(' + ')}</p>
          <button className="inv-secondary" type="button" onClick={() => {
            setBundles(bundles.filter(item => item.id !== bundle.id)); resetFailure();
          }}>Desagrupar {bundle.label}</button></div>)}
        <label>Nome do grupo LACP<input value={draftName} maxLength={60} onChange={event => setDraftName(event.target.value)} /></label>
        <label>Adicionar membro LACP<select value="" onChange={event => {
          if (event.target.value) setDraftMembers([...draftMembers, Number(event.target.value)]);
        }}><option value="">Selecione um enlace</option>{options.map(item =>
          <option key={item.id} value={item.id}>{physical(item)} · {gbps(item.capacity_bps)} Gb/s</option>)}</select></label>
        {draftMembers.map(id => <button className="inv-secondary" type="button" key={id}
          onClick={() => setDraftMembers(draftMembers.filter(item => item !== id))}>Remover {review.usable.find(item => item.id === id)?.code} do rascunho</button>)}
        <button className="inv-secondary" type="button" disabled={draftMembers.length < 2 || !draftName.trim()} onClick={() => {
          setBundles([...bundles, { id: `lacp-${draftMembers.join('-')}`, label: draftName.trim(), members: draftMembers }]);
          setDraftMembers([]); setDraftName(''); resetFailure();
        }}>Usar grupo no cenário</button>
      </details>
      <div className="inv-form">
        <label>Equipamento de saída principal<select value={primary} onChange={event => {
          setPrimary(event.target.value);
          if (secondary === event.target.value) setSecondary('');
        }}><option value="">Selecione</option>{nodes.map(([id, item]) => <option key={id} value={id}>{endpoint(item)}</option>)}</select></label>
        <label>Equipamento de saída secundário (opcional)<select value={secondary} onChange={event => setSecondary(event.target.value)}>
          <option value="">Nenhum</option>{nodes.filter(([id]) => String(id) !== primary).map(([id, item]) =>
            <option key={id} value={id}>{endpoint(item)}</option>)}</select></label>
        <label>Simular queda de<select value={failed} onChange={event => { setFailed(event.target.value); resetProjection(); }}>
          <option value="">Nenhuma queda</option>
          {before.map(item => <option key={item.id} value={item.id}>{item.label} (circuito inteiro)</option>)}
          {before.filter(item => item.id.startsWith('lacp-')).flatMap(item => item.members.map(member =>
            <option key={member.id} value={`member:${member.id}`}>{member.code} (membro de {item.label})</option>))}
        </select></label>
      </div>
      <BackboneSketch nodes={review.assets} before={before} post={after} roots={roots} lost={impact?.lostAssets ?? []} route={route} />
      {circuit && <section aria-label="Impacto simulado no backbone" className="inv-stack">
        <h4>Resultado: {circuit.label}</h4>
        <p>{alternate ? 'Há caminho físico alternativo entre as pontas (anel ou redundância paralela).' :
          'Não há caminho físico alternativo entre as pontas nos enlaces cadastrados e incluídos.'}</p>
        {residual && <p>Capacidade LACP no cenário: {gbps(residual.capacity)} de {gbps(circuit.capacity)} Gb/s com {residual.members.length} membro(s).</p>}
        {!impact ? <p>Selecione pelo menos uma saída para avaliar os POPs.</p> : <>
          <p><strong>{impact.sites.filter(site => site.remaining === 0).length} POP(s) sem caminho</strong> após a queda no modelo.</p>
          {impact.sites.map(site => <p key={site.id} className="inv-record">{site.code}: {site.remaining ? 'impacto parcial' : 'perdeu caminho'}
            {' · '}{site.lost} equipamento(s) antes alcançáveis sem rota; {site.remaining} ainda alcançável(is).</p>)}
          {!!impact.unknownCount && <p className="inv-muted">{impact.unknownCount} equipamento(s) já sem caminho de referência antes da falha; não contam como impacto novo.</p>}
          <p className="inv-muted">Estimativa de alcance físico, não indisponibilidade observada. Equipamentos sem enlace registrado ficam fora da análise. Trânsito entre aparelhos no mesmo POP exige ligação cadastrada.</p>
        </>}
      </section>}
      {circuit && progress && <section className="inv-stack" aria-label="Capacidade da contingência">
        <h4>Capacidade da contingência</h4>
        <p className="inv-muted">Declare a rota física que deseja testar entre as pontas A/Z abaixo. O sistema não presume roteamento. Informe carga e demanda para cada sentido separadamente.</p>
        <p>A: {endpoint(review.assets.get(circuit.a))} · Z: {endpoint(review.assets.get(circuit.z))}</p>
        {!!progress.links.length && <ol>{progress.links.map(item => <li key={item.id}>{item.label} · {gbps(item.capacity)} Gb/s</li>)}</ol>}
        {!progress.complete && !!progress.choices.length && <label>Próximo enlace da rota<select value="" onChange={event => {
          if (event.target.value) setRoute([...route, event.target.value]);
        }}><option value="">Selecione</option>{progress.choices.map(item =>
          <option key={item.id} value={item.id}>{item.label} → {endpoint(review.assets.get(other(item, progress.end)!))}</option>)}</select></label>}
        {!progress.complete && !progress.choices.length && <p>Sem próximo enlace nesse caminho.</p>}
        {!!route.length && <button className="inv-secondary" type="button" onClick={() => setRoute(route.slice(0, -1))}>Voltar um salto</button>}
        {progress.complete && <div className="inv-form">
          <label>Sentido em análise<select value={direction} onChange={event => setDirection(event.target.value as Direction)}>
            <option value="a-z">A → Z</option><option value="z-a">Z → A (mesmo trajeto ao contrário)</option>
          </select></label>
          <label>Tráfego redirecionado (Gb/s)<input type="number" min="0" step="any" value={demand[direction]}
            onChange={event => setDemand({ ...demand, [direction]: event.target.value })} /></label>
          {forecasts.map(row => <div className="inv-record" key={row.link.id}>
            <label>Carga base em {row.link.label} (Gb/s)<input type="number" min="0" step="any" value={baselines[direction][row.link.id] ?? ''}
              onChange={event => setBaselines({ ...baselines, [direction]: { ...baselines[direction], [row.link.id]: event.target.value } })} /></label>
            <p>{row.projected === null || row.utilization === null ? 'Sem dados suficientes' :
              `${gbps(row.projected)} / ${gbps(row.link.capacity)} Gb/s (${row.utilization.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%)`}</p>
          </div>)}
          <p role="status"><strong>{directionLabels[direction]} · {overloaded ? 'Capacidade insuficiente em pelo menos um salto.' : unknown ? 'Capacidade indeterminada: informe as cargas faltantes.' :
            forecasts.some(row => (row.utilization ?? 0) >= 80) ? 'Capacidade nominal suficiente, mas há salto com pelo menos 80% de utilização.' :
            'Capacidade nominal suficiente no cenário informado.'}</strong></p>
          <p className="inv-muted">Carga manual, não telemetria. Não conte o tráfego redirecionado também na base. O agregado LACP não garante a taxa de um fluxo nem equilíbrio de hash.</p>
        </div>}
      </section>}
    </>}
  </section>;
}
