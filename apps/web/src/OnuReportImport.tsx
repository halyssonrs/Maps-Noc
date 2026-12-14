import { useEffect, useState } from 'react';

const base = '/api/v1/correlation/onu-imports';
const brands = { huawei: 'Huawei', parks: 'Parks', zte: 'ZTE', intelbras: 'Intelbras' };
const labels = {
  ready: 'Prontas', pending: 'Pendentes', conflict: 'Conflitos', invalid: 'Inválidas',
  duplicate: 'Repetidas', existing: 'Já registradas', applied: 'Aplicadas',
};
const PAGE = 50;
type Brand = keyof typeof brands;
type State = keyof typeof labels;
type Batch = {
  id: number; olt_id: number; pon_ids: number[]; manufacturer: Brand;
  created_at: string; applied_at: string | null; counts: Record<State, number>;
};
type Entry = {
  row: number; state: State; detail: string; pon?: string; slot?: number; onu_id?: number;
  serial_mask?: string; asset?: { id: number; code: string };
};
type Review = Batch & { stamp: string | null; total: number; items: Entry[] };

async function json<T>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(base + path, {
    signal,
    ...(data && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Confira os campos e o arquivo.');
  return payload as T;
}
const message = (err: unknown) => err instanceof Error ? err.message : 'Falha na consulta.';

export function OnuReportImport({ onSaved }: { onSaved: () => void }) {
  const [olts, setOlts] = useState<{ id: number; code: string }[]>([]);
  const [ports, setPorts] = useState<{ id: number; label: string }[]>([]);
  const [olt, setOlt] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [manufacturer, setBrand] = useState<Brand>('huawei');
  const [delimiter, setDelimiter] = useState<'comma' | 'semicolon' | 'tab'>('comma');
  const [report, setReport] = useState('');
  const [columns, setColumns] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<Batch[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [state, setState] = useState<State | ''>('');
  const [offset, setOffset] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    json<{ olts: typeof olts }>('/scope', undefined, controller.signal).then(v => setOlts(v.olts))
      .catch(err => { if (!controller.signal.aborted) setError(message(err)); });
    json<{ items: Batch[] }>('', undefined, controller.signal).then(v => setHistory(v.items))
      .catch(err => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setPorts([]); setSelected([]);
    if (!olt) return;
    json<{ ports: typeof ports }>(`/scope?olt_id=${olt}`, undefined, controller.signal)
      .then(v => setPorts(v.ports)).catch(err => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [olt]);

  function update(item: Review) {
    setReview(item); setConfirmed(false); setOffset(0); setState('');
    setHistory(previous => [item, ...previous.filter(row => row.id !== item.id)].slice(0, 25));
  }
  async function run(action: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (err) { setError(message(err)); setConfirmed(false); }
    finally { setBusy(false); }
  }
  async function pickPage(batch: number, nextOffset = 0, nextState: State | '' = '') {
    const params = new URLSearchParams({ offset: String(nextOffset), limit: String(PAGE) });
    if (nextState) params.set('state', nextState);
    const response = await json<Review>(`/${batch}?${params}`);
    setReview(response); setState(nextState); setOffset(nextOffset); setConfirmed(false);
  }
  const shortDate = (date: string) => new Date(date).toLocaleString('pt-BR');
  const preview = () => run(async () => {
    setConfirmed(false);
    const map = Object.fromEntries(Object.entries(columns).filter(([, value]) => value).map(([key, value]) => [key, Number(value)]));
    const result = await json<Review>('', { olt_id: Number(olt), pon_ids: selected, manufacturer, delimiter, report, columns: map });
    update(result);
    setReport('');
    setNotice(`Lote #${result.id} revisado. Nenhum equipamento ou registro foi alterado.`);
  });

  return <section className="inv-stack" aria-label="Importação de ONUs em lote">
    <p>Importe um CSV/TSV normalizado, até 1 MB e 10.000 registros. Nenhum comando será enviado à OLT. O perfil só interpreta o cabeçalho.</p>
    <form className="inv-form inv-stack" onSubmit={e => { e.preventDefault(); void preview(); }}>
      <fieldset disabled={busy} className="inv-stack">
        <label>OLT cadastrada <select required value={olt} onChange={e => setOlt(e.target.value)}>
          <option value="">Selecione a OLT</option>
          {olts.map(a => <option key={a.id} value={a.id}>{a.code}</option>)}
        </select></label>
        {olt && <fieldset>
          <legend>PONs do lote ({selected.length}/256)</legend>
          {!ports.length && <p className="inv-muted">Nenhuma porta PON ativa disponível.</p>}
          <div className="inv-stack" style={{maxHeight: 150, overflow: 'auto'}}>
            {ports.map(port => <label key={port.id}>
              <input type="checkbox" checked={selected.includes(port.id)} disabled={selected.length >= 256 && !selected.includes(port.id)}
                onChange={e => setSelected(previous => e.target.checked ? [...previous, port.id] : previous.filter(id => id !== port.id))} />
              {' '}{port.label}
            </label>)}
          </div>
        </fieldset>}
        <label>Perfil de cabeçalho <select value={manufacturer} onChange={e => setBrand(e.target.value as Brand)}>
          {Object.entries(brands).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label>Separador <select value={delimiter} onChange={e => setDelimiter(e.target.value as typeof delimiter)}>
          <option value="comma">Vírgula (CSV)</option><option value="semicolon">Ponto e vírgula (CSV)</option><option value="tab">Tabulação (TSV)</option>
        </select></label>
        <label>Arquivo CSV ou TSV
          <input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={async e => {
            const file = e.currentTarget.files?.[0]; e.currentTarget.value = '';
            if (!file) return;
            setReport(''); setError('');
            if (file.size > 1_000_000) { setError('O arquivo ultrapassa 1 MB.'); return; }
            try { setReport(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())); }
            catch { setError('Use um arquivo UTF-8 válido.'); }
          }} />
        </label>
        <label>Ou cole o relatório sem dados de clientes
          <textarea rows={5} maxLength={1_000_000} value={report} onChange={e => setReport(e.target.value)} />
        </label>
        <details>
          <summary>Mapear colunas manualmente</summary>
          <p>Informe a posição do campo no cabeçalho, começando em 1. Em branco usa o perfil selecionado.</p>
          {([['serial','Serial'],['slot','Slot'],['pon','Porta PON'],['onu_id','ONU ID']] as const).map(([key,title]) =>
            <label key={key}>Coluna: {title}<input min={1} max={64} type="number" value={columns[key] ?? ''}
              onChange={e => setColumns({...columns, [key]: e.target.value})} /></label>)}
        </details>
        <details><summary>Ver exemplo fictício</summary><pre>{'serial,slot,pon,onu_id\nTESTE00010001,1,0/1/0,12'}</pre></details>
        <button type="submit" className="inv-primary" disabled={!olt || !selected.length || !report.trim() || busy}>Gerar prévia de ONUs</button>
      </fieldset>
    </form>
    {error && <p className="inv-error" role="alert">{error}</p>}
    {notice && <p className="inv-success" role="status">{notice}</p>}
    {busy && <p role="status">Processando lote…</p>}
    {review && <section className="inv-record inv-stack" aria-label="Prévia do lote de ONUs">
      <h3>Lote #{review.id} · {brands[review.manufacturer]}</h3>
      <p>OLT {olts.find(a => a.id === review.olt_id)?.code ?? `#${review.olt_id}`} · {review.pon_ids.length} PON(s)</p>
      <div className="inv-grid">{Object.entries(labels).map(([key, label]) => <span key={key}>{label}: {review.counts[key as State] ?? 0}</span>)}</div>
      <label>Filtrar linhas <select value={state} disabled={busy} onChange={e => {
        const filter = e.target.value as State | '';
        void run(() => pickPage(review.id, 0, filter));
      }}><option value="">Todas</option>{Object.entries(labels).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      {!review.items.length && <p>Nenhuma linha nesse filtro.</p>}
      {review.items.map(line => <article className="inv-record" key={line.row}>
        <strong>Linha {line.row} · {labels[line.state]}</strong>
        {line.serial_mask && <p>{line.serial_mask} · {line.asset?.code ?? 'Sem ativo local'} · slot {line.slot} · PON {line.pon} · ONU {line.onu_id}</p>}
        <p>{line.detail}</p>
      </article>)}
      <div className="inv-tabs">
        <button type="button" disabled={busy || offset === 0} onClick={() => void run(() => pickPage(review.id, offset - PAGE, state))}>Anterior</button>
        <span>{offset+review.items.length} / {review.total}</span>
        <button type="button" disabled={busy || offset+PAGE >= review.total} onClick={() => void run(() => pickPage(review.id, offset + PAGE, state))}>Próxima</button>
      </div>
      <button type="button" className="inv-secondary" disabled={busy} onClick={() => void run(async () => {
        update(await json<Review>(`/${review.id}/reprocess`, {}));
        setNotice('Lote reprocessado com o inventário atual.');
      })}>Reprocessar lote</button>
      {!!review.stamp && review.counts.ready > 0 && <>
        <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />
          {' '}Revisei e confirmo os {review.counts.ready} registros prontos. Pendências não serão aplicadas.</label>
        <button type="button" className="inv-primary" disabled={busy || !confirmed} onClick={() => void run(async () => {
          const result = await json<Review>(`/${review.id}/apply`, { stamp: review.stamp, confirmed: true });
          update(result); onSaved();
          setNotice(`${result.counts.applied} registros locais adicionados. Nenhuma alteração na OLT.`);
        })}>Aplicar registros prontos</button>
      </>}
    </section>}
    <section className="inv-stack" aria-label="Lotes anteriores de ONUs">
      <h3>Lotes anteriores</h3>
      {!history.length && <p className="inv-muted">Ainda não há lotes.</p>}
      {history.map(batch => <button className="inv-secondary" key={batch.id} disabled={busy} onClick={() => void run(() => pickPage(batch.id))}>
        Lote #{batch.id} · {brands[batch.manufacturer]} · {shortDate(batch.created_at)} · {batch.counts.pending ?? 0} pendente(s)
      </button>)}
      {history.length === 25 && <button type="button" className="inv-secondary" disabled={busy} onClick={() => void run(async () => {
        const after = Math.min(...history.map(row => row.id));
        const result = await json<{ items: Batch[] }>(`?before=${after}`);
        if (result.items.length) setHistory(result.items);
        else setNotice('Não há lotes mais antigos.');
      })}>Lotes mais antigos</button>}
    </section>
  </section>;
}
