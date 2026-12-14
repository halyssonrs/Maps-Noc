import { useEffect, useRef, useState } from 'react';
import './incidentLab.css';

const scenarios = {
  partial: 'Queda parcial com LOS',
  total: 'Queda total da PON',
  'no-radius': 'Queda total sem Accounting',
};
type Scenario = keyof typeof scenarios;
type Result = {
  state: 'opening' | 'held' | 'recovery'; outcome: string; confidence: string;
  total: number; offline: number; online: number; unknown: number;
  ctos: string[]; candidates: string[]; blocker: string | null;
};
type Step = {
  elapsed_seconds: number; label: string; expected: Result; actual: Result; checks_passed: boolean;
  ctos: { code: string; status: string; offline: number; online: number; unknown: number }[];
  cables: { code: string; scope: string }[];
  radius_available: boolean; telegram_preview: string | null;
  evidence: { source: string; kind: string; count: number }[];
};
type Run = {
  scenario: Scenario; synthetic: true; olt: string; pon: string;
  topology: { trunk: string; branches: { cto: string; cable: string }[] }; steps: Step[];
};

const outcome: Record<string, string> = {
  candidate: 'Trecho suspeito', ambiguous: 'Vários trechos suspeitos',
  upstream_or_power: 'Causa não isolada (montante ou energia)', no_event: 'Sem queda observada',
  insufficient_data: 'Evidência insuficiente', isolated: 'Queda isolada',
  no_common_segment: 'Sem trecho comum',
};
const confidence: Record<string, string> = { none: 'Sem hipótese', low: 'Baixa', medium: 'Média' };
const state = { opening: 'Abertura simulada', held: 'Incidente permanece aberto', recovery: 'Recuperação simulada' };
const blocker: Record<string, string> = {
  sources: 'Fontes indisponíveis ou desatualizadas.',
  sessions: 'Ainda faltam sessões recentes confirmadas após a queda.',
  clear: 'Falta confirmar a normalização de todos os alarmes.',
  paths: 'Falta confirmar a reconexão das ONUs afetadas.',
  alarm: 'Há um alarme impeditivo ativo.',
};
const evidence: Record<string, string> = {
  pon_down: 'Alarme de queda total', pon_partial: 'Alarme de queda parcial', los: 'Perda de sinal (LOS)',
  confirmed_stops_in_window: 'Quedas contemporâneas confirmadas',
  online_after_last_stop_with_complete_path: 'Leituras online para comparação',
  candidate_segments_after_online_comparison: 'Trechos suspeitos após comparação',
  observations_without_current_stops: 'Leituras online sem novas quedas',
  affected_paths_missing_or_conflicting: 'Caminhos ausentes ou conflitantes',
};
const boxState: Record<string, string> = { affected: 'Afetada', mixed: 'Impacto misto', potential: 'Impacto potencial' };

function Schematic({ run, step }: { run: Run; step: Step }) {
  return <figure className="lab-topology">
    <figcaption>Topologia esquemática fictícia (não altera o mapa operacional)</figcaption>
    <div className="lab-olt"><strong>{run.olt}</strong> · {run.pon}</div>
    <div className={'lab-trunk' + (step.actual.candidates.includes(run.topology.trunk) ? ' lab-suspect' : '')}>
      {run.topology.trunk}
    </div>
    <ul aria-label="Ramais e CTOs fictícios">
      {run.topology.branches.map(branch => {
        const box = step.ctos.find(item => item.code === branch.cto);
        const cable = step.cables.find(item => item.code === branch.cable);
        return <li key={branch.cto}>
          <span className={cable ? 'lab-suspect' : ''}>{branch.cable}{cable && <small>
            {cable.scope === 'fiber' ? 'Fibra suspeita' : 'Cabo suspeito'}
          </small>}</span>
          <strong>{branch.cto}</strong>
          <small className={box ? 'lab-affected' : ''}>{box ? boxState[box.status] : 'Sem impacto indicado'}</small>
          {box && <small>{box.offline} offline · {box.online} online · {box.unknown} sem evidência</small>}
        </li>;
      })}
    </ul>
  </figure>;
}

function ResultSummary({ result }: { result: Result }) {
  return <div>
    <strong>{state[result.state]}</strong>
    <p>{outcome[result.outcome] ?? result.outcome} · Confiança: {confidence[result.confidence]}</p>
    <p>{result.total} vinculados · {result.offline} offline observados · {result.online} online · {result.unknown} sem evidência</p>
    <p>CTOs: {result.ctos.join(', ') || 'nenhuma indicada'}</p>
    <p>Trechos suspeitos: {result.candidates.join(', ') || 'nenhum indicado'}</p>
    {result.blocker && <p>{blocker[result.blocker]}</p>}
  </div>;
}

export function IncidentLab() {
  const [scenario, setScenario] = useState<Scenario>('partial');
  const [run, setRun] = useState<Run | null>(null);
  const [step, setStep] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function simulate() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    setRun(null);
    setStep(0);
    try {
      const response = await fetch(`/api/v1/noc/incidents/lab?scenario=${encodeURIComponent(scenario)}`,
        { signal: controller.signal, credentials: 'same-origin' });
      if (!response.ok) throw new Error('Não foi possível iniciar o laboratório. Verifique o acesso e a disponibilidade da API.');
      const result = await response.json() as Run;
      if (result.synthetic !== true || result.scenario !== scenario || !result.steps?.length) {
        throw new Error('A API não retornou um cenário fictício válido.');
      }
      if (!controller.signal.aborted) setRun(result);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Falha na simulação.');
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const frame = run?.steps[step];
  return <section aria-label="Laboratório de incidentes" className="inv-stack">
    <h3>Laboratório de incidentes</h3>
    <p className="inv-muted">Dados fictícios. Não consulta o provedor, não altera incidentes e não envia Telegram.</p>
    <form className="inv-form" onSubmit={event => { event.preventDefault(); void simulate(); }}>
      <label>Cenário<select value={scenario} disabled={pending} onChange={event => {
        setScenario(event.target.value as Scenario);
        setRun(null); setError('');
      }}>
        {Object.entries(scenarios).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <button className="inv-primary" disabled={pending}>{pending ? 'Simulando…' : 'Iniciar reprodução'}</button>
    </form>
    {error && <p role="alert" className="inv-error">{error}</p>}
    {run && frame && <>
      <div className="inv-record inv-stack">
        <p role="status">Etapa {step+1}/{run.steps.length} · +{frame.elapsed_seconds} s · {frame.label}</p>
        <div className="inv-grid">
          <button type="button" className="inv-secondary" disabled={step === 0} onClick={() => setStep(old => old-1)}>Anterior</button>
          <button type="button" className="inv-secondary" disabled={step === run.steps.length-1} onClick={() => setStep(old => old+1)}>Próxima etapa</button>
        </div>
      </div>
      <Schematic run={run} step={frame} />
      <div className="inv-record inv-stack">
        <h4>Esperado × observado</h4>
        <p role="status">{frame.checks_passed ? 'Resultado corresponde ao esperado.' : 'Resultado diverge do esperado.'}</p>
        <div className="inv-grid lab-compare">
          <section aria-label="Resultado esperado"><h5>Esperado</h5><ResultSummary result={frame.expected} /></section>
          <section aria-label="Resultado observado"><h5>Observado</h5><ResultSummary result={frame.actual} /></section>
        </div>
        {!frame.radius_available && <p className="inv-muted">Accounting indisponível: a quantidade offline não pode ser confirmada.</p>}
        {frame.evidence.length > 0 && <details><summary>Evidências do motor</summary>
          <ul>{frame.evidence.map(({ source, kind, count }) => <li key={`${source}:${kind}`}>
            {source} · {evidence[kind] ?? kind} · {count}
          </li>)}</ul>
        </details>}
      </div>
      <section className="inv-record inv-stack" aria-label="Prévia de Telegram">
        <h4>Prévia de Telegram (sem envio)</h4>
        {frame.telegram_preview
          ? <pre className="lab-preview">{frame.telegram_preview}</pre>
          : <p>Nenhuma prévia de recuperação: o incidente ainda está aberto.</p>}
      </section>
    </>}
  </section>;
}
