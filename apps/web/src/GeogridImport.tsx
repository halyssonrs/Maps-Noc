import { useEffect, useState } from 'react';
import type { FeatureCollection, LineString, Point } from 'geojson';
import { cableMapColor, cableMapPalette } from './cableMapColors';
import { PendingCtos } from './PendingCtos';
import { ReauthFields, confirmIdentity, emptyCredentials } from './users/SecurityCenter';
import { InventoryPages } from './InventoryPages';
import { requestInventory, type Asset, type PendingCto } from './inventory';

const mappingFields = {
  type_field: 'Tipo do elemento', code_field: 'Código', origin_field: 'Origem do cabo', destination_field: 'Destino do cabo',
  pole_field: 'Poste da CTO', pop_field: 'POP do equipamento', strands_field: 'Quantidade de fibras',
};
type Mapping = Partial<Record<keyof typeof mappingFields, string>>;
type Status = 'ready' | 'duplicate' | 'rejected' | 'imported' | 'pending';
const statuses: Record<Status, string> = { ready: 'Apto', duplicate: 'Duplicado', rejected: 'Rejeitado', imported: 'Importado', pending: 'Pendente de poste' };
const kinds = { pole: 'Poste', cto: 'CTO', splice: 'Caixa de emenda', pop: 'POP', cable: 'Cabo' };

interface ImportRow {
  row: number; name: string; code: string | null; kind: keyof typeof kinds | null;
  status: Status; reason: string | null; geometry?: Point | LineString | null;
  generated_support?: boolean; support_assignment?: { mode: 'generated' | 'coincident'; pole_code: string };
  catalog_code?: string | null; source_code?: string; code_generated?: boolean; strands?: number | null; warnings?: string[];
  dependencies: { origin?: string; destination?: string; pole?: string; pop?: string };
}
interface Preview { token: string; rows: ImportRow[]; fields: string[]; counts: Record<Status, number> }
interface Batch { id: number; filename: string; created_at: string; undone_at: string | null; counts: Record<Status, number> }
interface Report extends Batch { rows: ImportRow[] }

export function GeogridImport({ onMap, onSaved, canUndo, pendingCtos, poles }: {
  pendingCtos: PendingCto[]; poles: Asset[];
  onMap: (collection: FeatureCollection) => void; onSaved: () => Promise<void>; canUndo: boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [profile, setProfile] = useState<'maps_noc' | 'manual'>('maps_noc');
  const [allowPending, setAllowPending] = useState(true);
  const [autoSupports, setAutoSupports] = useState(true);
  const [mapping, setMapping] = useState<Mapping>({});
  const [fields, setFields] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);
  const [credentials,setCredentials]=useState(emptyCredentials);
  const protectedMode=import.meta.env.VITE_SOUL_AUTH_REQUIRED==='true';
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState<Status | ''>('');

  useEffect(() => {
    const controller = new AbortController();
    requestInventory<Batch[]>('/geogrid/imports', { signal: controller.signal }).then(setBatches)
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, []);

  async function run(task: () => Promise<void>) {
    setPending(true);
    setError('');
    try { await task(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Não foi possível concluir a operação.'); }
    finally { setPending(false); }
  }

  async function analyze(commit: boolean) {
    if (!file || (commit && !preview)) return;
    if (file.size > 2_500_000) { setError('Envie um arquivo com até 2,5 MB.'); return; }
    const query = new URLSearchParams({ filename: file.name });
    if (profile === 'maps_noc') { query.set('profile', profile); query.set('auto_supports', String(autoSupports)); }
    query.set('allow_pending_ctos', String(allowPending));
    for (const [key, value] of Object.entries(mapping)) if (value) query.set(key, value);
    const request = { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file };
    setPage(0);
    setFilter('');
    if (commit && preview) {
      query.set('token', preview.token);
      const result = await requestInventory<Report>(`/geogrid/imports?${query}`, request);
      setReport(result);
      setPreview(null);
      setBatches(current => [result, ...current].slice(0, 30));
      await onSaved();
    } else {
      const result = await requestInventory<Preview>(`/geogrid/preview?${query}`, request);
      setFields(result.fields);
      setReport(null);
      setPreview(result);
    }
  }

  function showMap() {
    if (!preview) return;
    onMap({ type: 'FeatureCollection', features: preview.rows.flatMap(row => row.geometry ? [{
      type: 'Feature', geometry: row.geometry,
      properties: { name: row.code ?? row.name, preview_status: row.status },
    }] : []) });
  }

  function download() {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `importacao-geogrid-${report.id}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const result = report ?? preview;
  const pendingCount = result?.counts.pending ?? 0;
  const ready = preview?.counts.ready ?? 0;
  const pendingLabel = `${pendingCount} ${pendingCount === 1 ? 'pendente' : 'pendentes'}`;
  const confirmation = ready && pendingCount ? `${ready} aptos e ${pendingLabel}`
    : pendingCount ? pendingLabel : `${ready} aptos`;
  const generatedSupports = result?.rows.filter(row => row.generated_support).length ?? 0;
  const rows = result?.rows.filter(row => !filter || filter === row.status) ?? [];
  const totalPages = Math.max(1, Math.ceil(rows.length / 25));
  const currentPage = Math.min(page, totalPages - 1);

  return <section className="inv-stack" aria-label="Assistente de migração GeoGrid">
    <h3 className="inv-section-title">Migrar arquivos do GeoGrid</h3>
    <div className="inv-form">
      <label>Arquivo KML ou KMZ<input type="file" accept=".kml,.kmz" disabled={pending} onChange={event => {
        setFile(event.target.files?.[0] ?? null);
        setMapping({}); setPreview(null); setReport(null); setFields([]); setError(''); setConfirmUndo(false);
      }} /></label>
      <label>Perfil de importação<select aria-label="Perfil de importação" disabled={pending} value={profile} onChange={event => {
        const next = event.target.value as typeof profile;
        setProfile(next); setAutoSupports(next === 'maps_noc'); setAllowPending(next === 'maps_noc'); setMapping({}); setPreview(null); setReport(null);
      }}>
        <option value="maps_noc">Padrão Maps NOC (automático)</option>
        <option value="manual">Mapeamento manual</option>
      </select></label>
      {profile === 'maps_noc' && <p className="inv-muted">Detecta categorias, códigos, fibras e referências; gera identificadores quando necessário.
        Aplica os códigos do catálogo e a cor automática do cabo. Revise somente duplicidades e informações ausentes.</p>}
      <p className="inv-muted">Se precisar revisar o suporte de uma CTO, informe no campo <strong>Poste da CTO</strong> o identificador do poste físico,
        não o código de catálogo. Use “01” somente se esse for o identificador do poste que suporta a CTO.</p>
      {fields.length > 0 && <details className="inv-record">
        <summary>Mapear campos do arquivo</summary>
        <div className="inv-form">{Object.entries(mappingFields).map(([key, label]) => {
          const field = key as keyof Mapping;
          return <label key={key}>{label}<select disabled={pending} value={mapping[field] ?? ''} onChange={event => {
            setMapping(previous => ({ ...previous, [field]: event.target.value }));
            setPreview(null);
          }}><option value="">Detectar automaticamente</option>
            {fields.map(name => <option key={name}>{name}</option>)}
          </select></label>;
        })}</div>
      </details>}
      {profile === 'maps_noc' && <label className="geogrid-pending-option"><input type="checkbox" checked={autoSupports} disabled={pending} onChange={event => {
        setAutoSupports(event.target.checked); setPreview(null);
      }} /><span>Criar ou vincular postes para CTOs e caixas de emenda automaticamente</span></label>}
      {profile === 'maps_noc' && autoSupports && <p className="inv-muted">Usa a coordenada da caixa, sem deslocá-la. Um poste coincidente único pode ser reutilizado.
        O suporte inferido fica marcado para conferência em campo; não são criadas fusões.</p>}
      <label className="geogrid-pending-option"><input type="checkbox" checked={allowPending} disabled={pending} onChange={event => {
        setAllowPending(event.target.checked); setPreview(null);
      }} /><span>Importar CTOs sem poste como pendentes</span></label>
      <button type="button" className="inv-secondary" disabled={!file || pending} onClick={() => void run(() => analyze(false))}>Gerar prévia</button>
    </div>
    <PendingCtos entries={pendingCtos} poles={poles} onMap={onMap} onSaved={onSaved} />
    {error && <p role="alert" className="inv-error">{error}</p>}
    {pending && <p role="status">Processando lote…</p>}
    {result && <section className="inv-stack" aria-label={report ? 'Relatório da importação' : 'Resultado da prévia'}>
      <h3 className="inv-section-title">{report ? `Lote ${report.id}` : 'Prévia da importação'}</h3>
      <p>{report ? `${report.counts.imported} importados` : `${preview?.counts.ready} aptos`} · {result.counts.duplicate} duplicados · {result.counts.rejected} rejeitados{pendingCount > 0 && ` · ${pendingLabel} de poste`}</p>
      {generatedSupports > 0 && <p className="inv-muted">{generatedSupports} poste(s) {report ? 'gerados' : 'a criar'} automaticamente, incluídos no total acima. Conferir em campo.</p>}
      {report && pendingCount > 0 && <p className="inv-muted">O relatório mostra o que estava pendente quando o lote foi importado. Veja acima a lista atual.</p>}
      {report?.undone_at && <p role="status" className="inv-success">Importação desfeita.</p>}
      {preview && <div className="inv-actions">
        <button type="button" className="inv-secondary" disabled={!preview.rows.some(row => row.geometry) || pending} onClick={showMap}>Ver prévia no mapa</button>
        <button type="button" className="inv-primary" disabled={!(ready || pendingCount) || pending} onClick={() => void run(() => analyze(true))}>Importar {confirmation}</button>
      </div>}
      {report && <div className="inv-actions">
        <button type="button" className="inv-secondary" onClick={download}>Baixar relatório</button>
        {canUndo && !report.undone_at && !confirmUndo && <button type="button" className="inv-danger" disabled={pending} onClick={() => setConfirmUndo(true)}>Desfazer lote</button>}
      </div>}
      {report && confirmUndo && !report.undone_at && <div className="inv-record inv-stack">
        <p>Remover definitivamente os registros criados pelo lote {report.id}?</p>
        {protectedMode&&<ReauthFields value={credentials} onChange={setCredentials} disabled={pending}/>}
        <div className="inv-actions">
          <button type="button" className="inv-secondary" onClick={() => {setConfirmUndo(false);setCredentials(emptyCredentials());}}>Cancelar</button>
          <button type="button" className="inv-danger" disabled={pending||(protectedMode&&!credentials.password)} onClick={() => void run(async () => {
            if(protectedMode){const verification=confirmIdentity(credentials);setCredentials(emptyCredentials());await verification;}
            const undone = await requestInventory<Report>(`/geogrid/imports/${report.id}/undo`, { method: 'POST' });
            setReport(undone); setConfirmUndo(false);
            setBatches(current => current.map(batch => batch.id === undone.id ? undone : batch));
            await onSaved();
          })}>Confirmar reversão</button>
        </div>
      </div>}
      <label className="inv-form">Filtrar resultado<select value={filter} onChange={event => { setFilter(event.target.value as Status | ''); setPage(0); }}>
        <option value="">Todos</option>{Object.entries(statuses).filter(([key]) => result.counts[key as Status] > 0)
          .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {rows.slice(currentPage * 25, (currentPage + 1) * 25).map(row => <article key={row.row} className="inv-record">
        <div className="inv-record-title"><strong>{row.code ?? (row.name || `Feição ${row.row}`)}</strong><span>{statuses[row.status]}</span></div>
        <p>{row.generated_support ? 'Poste inferido da caixa' : `Feição ${row.row}`}{row.kind && ` · ${kinds[row.kind]}`}{row.catalog_code && ` · Catálogo ${row.catalog_code}`}</p>
        {row.support_assignment && <small>Poste {row.support_assignment.pole_code} · {row.support_assignment.mode === 'generated' ? 'gerado automaticamente' : 'coincidente reaproveitado'} (conferir em campo)</small>}
        {row.code_generated && <small>Identificador automático · Origem: {row.source_code}</small>}
        {row.kind === 'cable' && row.strands != null && <small className="cable-color-preview"><i aria-hidden="true" style={{backgroundColor: cableMapColor(row.strands)}} />
          {row.strands} FO · {cableMapPalette.find(item => item.fibers === row.strands)?.name ?? 'Cor padrão'} (automática)</small>}
        {row.warnings?.map(warning => <small key={warning} className="inv-muted">{warning}</small>)}
        {row.reason && <small>{row.reason}</small>}
        {(row.dependencies.origin || row.dependencies.destination) && <small>Origem {row.dependencies.origin ?? '—'} · Destino {row.dependencies.destination ?? '—'}</small>}
        {row.dependencies.pole && !row.support_assignment && <small>Poste {row.dependencies.pole}</small>}
        {row.dependencies.pop && <small>POP {row.dependencies.pop}</small>}
      </article>)}
      <InventoryPages page={currentPage} total={totalPages} onPage={setPage} />
    </section>}
    {!!batches.length && <label className="inv-form">Relatórios recentes<select value={report?.id ?? ''} disabled={pending} onChange={event => {
      const id = event.target.value;
      if (!id) { setReport(null); return; }
      void run(async () => {
        setReport(await requestInventory<Report>(`/geogrid/imports/${id}`));
        setPreview(null); setPage(0); setFilter(''); setConfirmUndo(false);
      });
    }}><option value="">Selecionar lote</option>{batches.map(batch => <option key={batch.id} value={batch.id}>
      {batch.id} · {batch.filename}{batch.undone_at ? ' · desfeito' : ''}
    </option>)}</select></label>}
  </section>;
}
