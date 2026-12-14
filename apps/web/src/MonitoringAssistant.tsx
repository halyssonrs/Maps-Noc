import { useEffect, useRef, useState } from 'react';
import { zabbixRequest } from './monitoring';
import type { Inventory } from './inventory';

type Scope = { site_id: number; q: string; limit: number; after: number };
type Action = { id: string; kind: 'host' | 'port'; asset_id: number; name: string; requires?: string | null; role?: string };
type Row = {
  asset_id: number; code: string; name: string | null; kind: string; vendor: string | null; model: string | null;
  host: { id: string; name: string; templates: string[] } | null; status: string; netbox: string;
  ports: { id: number; label: string; kind: string; status: string; netbox?: string; key: string | null; unit: string | null }[];
  correlation: { rows: number; host_disagreements: number; queried: number; observed: number };
};
type Preview = {
  mode: 'live' | 'demo' | 'indisponivel'; next: number | null; rows: Row[]; actions: Action[];
  stamp: string; too_many: boolean; rules_valid: boolean | null;
  radius: { state: string; mode: string; queried: number; truncated: boolean };
  optical_draft: Record<string, unknown> | null;
};
const description: Record<string, string> = {
  preservado: 'Vínculo ou item existente preservado', sugerido: 'Sugestão para revisão',
  vinculos_multiplos: 'Mais de um vínculo. Revise manualmente.',
  vinculo_sem_cache: 'Host vinculado sem leitura atual', ambiguo: 'Correspondência ambígua',
  sem_correspondencia: 'Sem identidade exata no cache',
  cache_indisponivel: 'Coleta recente indisponível',
  revisao_cruzada: 'Confira a divergência no NetBox ou no vínculo da OLT antes de aplicar',
  regra_pon_confirmada: 'Regra PON existente com amostra válida',
  regra_pon_sem_amostra: 'Regra PON existente sem amostra válida',
  regra_pon_ambigua: 'Mais de uma leitura para a regra PON',
  sem_item_compativel: 'Nenhum item compatível identificado',
  sem_amostra_recente: 'Sem amostra recente utilizável',
  unidade_ou_estado_incompativel: 'Unidade ou estado incompatível',
};
const netboxLabels: Record<string, string> = { ausente: 'sem vínculo local', conflito: 'conflito', vinculado: 'vínculo local único' };
const radiusLabels: Record<string, string> = { ok: 'consulta concluída', nao_consultado: 'não consultado', disabled: 'desabilitado', unavailable: 'indisponível' };
const errorText = (e: unknown) => e instanceof Error ? e.message : 'A consulta não pôde ser concluída.';

export default function MonitoringAssistant({ sites, onApplied }: {
  sites: Inventory['sites']; onApplied: () => void;
}) {
  const [site, setSite] = useState('');
  const [query, setQuery] = useState('');
  const [radius, setRadius] = useState(false);
  const [ready, setReady] = useState<{ scope: Scope; data: Preview } | null>(null);
  const [previous, setPrevious] = useState<number[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function clear() {
    setReady(null); setSelected(new Set()); setConfirmed(false); setError(''); setNotice('');
  }

  async function request(path: string, payload: object) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true); setError(''); setNotice('');
    try {
      return await zabbixRequest(path, {
        method: 'POST', signal: controller.signal, body: JSON.stringify(payload),
      });
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorText(failure));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function preview(after: number, history: number[]) {
    if (!site || busy) return;
    clear(); setPrevious(history);
    const scope = { site_id: Number(site), q: query.trim(), limit: 5, after };
    const result = await request('/assistant/preview', { scope, check_radius: radius }) as Preview | undefined;
    if (result) setReady({ scope, data: result });
  }

  async function apply() {
    if (!ready || busy || !confirmed || !selected.size) return;
    const result = await request('/assistant/apply', {
      scope: ready.scope, stamp: ready.data.stamp, selected: [...selected], confirmed: true,
    }) as { hosts: number; ports: number } | undefined;
    if (!result) return;
    clear();
    setNotice(`Vínculos locais salvos: ${result.hosts} hosts e ${result.ports} portas. As fontes externas não foram alteradas.`);
    onApplied();
  }

  function toggle(action: Action) {
    setSelected(old => {
      const next = new Set(old);
      if (next.has(action.id)) {
        next.delete(action.id);
        ready?.data.actions.filter(item => item.requires === action.id).forEach(item => next.delete(item.id));
      } else {
        next.add(action.id);
        if (action.requires) next.add(action.requires);
      }
      return next;
    });
    setConfirmed(false);
  }

  function exportDraft() {
    if (!ready?.data.optical_draft) return;
    const blob = new Blob([JSON.stringify(ready.data.optical_draft, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'proposta-optica-maps-noc.json'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className="inv-stack" aria-label="Configuração assistida do monitoramento">
    <p className="inv-muted">Confira hosts e itens encontrados no cache Zabbix. A seleção e a confirmação gravam apenas vínculos novos no inventário local.</p>
    <form className="inv-form" onSubmit={event => { event.preventDefault(); void preview(0, []); }}>
      <label>POP piloto<select required value={site} disabled={busy} onChange={event => {
        setSite(event.target.value); clear(); setPrevious([]);
      }}><option value="">Selecione um POP</option>
        {sites.map(pop => <option key={pop.id} value={pop.id}>{pop.name} · {pop.code}</option>)}
      </select></label>
      <label>Filtrar equipamentos<input maxLength={120} disabled={busy} value={query}
        onChange={event => { setQuery(event.target.value); clear(); setPrevious([]); }} placeholder="Código, nome ou modelo" /></label>
      <label><input type="checkbox" checked={radius} disabled={busy} onChange={event => {
        setRadius(event.target.checked); clear(); setPrevious([]);
      }} /> Conferir uma amostra de Accounting no RADIUS</label>
      <button type="submit" className="inv-secondary" disabled={!site || busy}>Gerar prévia de vínculos</button>
    </form>
    {notice && <p className="inv-success" role="status">{notice}</p>}
    {error && <p className="inv-error" role="alert">{error}</p>}
    {busy && <p role="status">Processando revisão…</p>}
    {ready && <>
      <p className="inv-muted">Cache Zabbix: {ready.data.mode === 'live' ? 'real' : ready.data.mode === 'demo' ? 'demonstração, sem aplicação' : 'sem coleta recente'}.
        {' '}RADIUS: {radiusLabels[ready.data.radius.state] ?? 'sem confirmação'}
        {ready.data.radius.mode === 'demo' ? ' (simulado)' : ''}
        {ready.data.radius.queried ? ` · ${ready.data.radius.queried} logins consultados, não exibidos` : ''}
        {ready.data.radius.truncated ? ' · amostra limitada.' : '.'}</p>
      {ready.data.too_many && <p className="inv-error">O lote excede o limite da revisão. Filtre por equipamento e gere outra prévia.</p>}
      {!ready.data.rules_valid && <p className="inv-error">Arquivo de diagnóstico inválido. Nenhuma regra óptica será exportada.</p>}
      {!ready.data.rows.length && <p className="inv-muted">Nenhum equipamento no recorte.</p>}
      {ready.data.rows.map(row => <article key={row.asset_id} className="inv-record">
        <div className="inv-record-title"><strong>{row.code}{row.name && row.name !== row.code ? ` · ${row.name}` : ''}</strong><small>{row.kind}</small></div>
        <p>{[row.vendor,row.model].filter(Boolean).join(' · ')}</p>
        <p>Zabbix · {row.host ? `${row.host.name} · ` : ''}{description[row.status] ?? row.status}</p>
        {row.host?.templates.length ? <p>Templates · {row.host.templates.join(' · ')}</p> : null}
        <p>NetBox · {netboxLabels[row.netbox] ?? 'sem confirmação'}</p>
        <p>Correlações registradas: {row.correlation.rows} · divergências com o host da OLT: {row.correlation.host_disagreements}</p>
        {row.correlation.queried > 0 && <p>Accounting observado: {row.correlation.observed}/{row.correlation.queried}. Ausência não confirma queda.</p>}
        {!!row.ports.length && <details>
          <summary>{row.ports.length} portas analisadas</summary>
          <ul>{row.ports.map(port => <li key={port.id}>{port.label} · {description[port.status] ?? port.status}
            {port.key && <> · <code>{port.key}</code>{port.unit ? ` (${port.unit})` : ''}</>}
            {port.netbox && <> · NetBox: {netboxLabels[port.netbox]}</>}</li>)}</ul>
        </details>}
        {ready.data.actions.filter(item => item.asset_id === row.asset_id).map(action =>
          <label key={action.id} className="inv-muted" style={{ display: 'block', overflowWrap: 'anywhere' }}>
            <input type="checkbox" disabled={busy} checked={selected.has(action.id)} onChange={() => toggle(action)} /> {action.name}
          </label>)}
      </article>)}
      <div className="inv-tabs">
        <button type="button" disabled={busy || !previous.length} onClick={() => void preview(previous[previous.length - 1], previous.slice(0, -1))}>Lote anterior</button>
        <button type="button" disabled={busy || ready.data.next === null} onClick={() => {
          if (ready.data.next !== null) void preview(ready.data.next, [...previous, ready.scope.after]);
        }}>Próximo lote</button>
      </div>
      {ready.data.optical_draft && <>
        <p className="inv-muted">O trecho JSON é uma proposta para combinar com o arquivo de diagnóstico existente. Não substitui o arquivo nem ativa alertas.</p>
        <button type="button" className="inv-secondary" onClick={exportDraft}>Baixar proposta óptica (JSON)</button>
      </>}
      {ready.data.actions.length > 0 ? <div className="inv-stack">
        <button type="button" className="inv-secondary" disabled={busy} onClick={() => {
          setSelected(new Set(ready.data.actions.map(a => a.id))); setConfirmed(false);
        }}>Selecionar sugestões deste lote</button>
        <label><input type="checkbox" checked={confirmed} disabled={!selected.size || busy} onChange={event => setConfirmed(event.target.checked)} />
          {' '}Revisei as identidades, os itens e as pendências. Confirmo {selected.size} vínculos no Maps NOC.</label>
        <button type="button" className="inv-secondary" disabled={busy || !confirmed || !selected.size} onClick={() => void apply()}>Aplicar vínculos selecionados</button>
      </div> : <p className="inv-muted">Nenhum vínculo novo pronto para aplicar neste lote.</p>}
    </>}
  </section>;
}
