import { BookOpen, ClipboardList, Crosshair, FileDown, GitBranch, Layers3, MapPinned, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { FeatureCollection } from 'geojson';
import { ArchiveDialog, type DeletionTarget } from './deletionUi';
import { InventoryConnections } from './InventoryConnections';
import { InventoryForm, type EditableRecord, type PickLocation } from './InventoryForm';
import { InventoryPages } from './InventoryPages';
import { InventoryCatalog } from './InventoryCatalog';
import { GeogridImport } from './GeogridImport';
import { AssignProject, InventoryHistory, ProjectManager } from './InventoryProjects';
import type { Coordinate } from './data';
import { CableSheet, EquipmentSheet } from './InventoryTechnicalSheet';
import {
  inventoryTable, inventoryTitles, linkTitles, portLabel, requestInventory, traceGeometry, types,
  type Inventory, type InventoryKind, type Asset, type Port, type Trace,
} from './inventory';

export type MapRegistration = {
  kind: InventoryKind;
  record?: EditableRecord;
  point?: Coordinate;
  line?: Coordinate[];
  mountId?: number;
  focusReserve?: boolean;
  cableMode?: 'edit' | 'ends';
};

interface Props {
  registration?: MapRegistration;
  projectId: number | null;
  onProject: (id: number | null) => void;
  data: Inventory | null;
  loading: boolean;
  loadError: string;
  picking: boolean;
  mapPreviewOnly: boolean;
  canUndoImport: boolean;
  trace: Trace | null;
  onClose: () => void;
  onReload: () => Promise<void>;
  onPick: PickLocation;
  onCenter: (collection: FeatureCollection) => void;
  onGeogridMap: (collection: FeatureCollection) => void;
  onTrace: (trace: Trace | null) => void;
  onOpenPort: (port: Port) => void;
  onOpenCable: (id: number) => void;
  onOpenBox: (id: number) => void;
  onOpenPop: (id: number) => void;
}

function entries(data: Inventory, kind: InventoryKind): EditableRecord[] {
  if (kind === 'pon' || kind === 'optical') return data.ports.filter((port) => port.kind === kind);
  const table = inventoryTable(kind);
  if (table === 'assets') return data.assets.filter((asset) => asset.kind === kind);
  if (table === 'ports') return [];
  return data[table];
}

function downloadDocumentation(data: Inventory) {
  const document = {
    data: 'Inventário FTTH',
    generated_at: new Date().toISOString(),
    ...data,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' }));
  const link = window.document.createElement('a');
  link.href = url;
  link.download = 'inventario-ftth.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function CustomerServiceForm({ customerId, data, onSaved }: { customerId: number; data: Inventory; onSaved: () => Promise<void> }) {
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const services = data.services.filter(({ customer_id }) => customer_id === customerId);
  const onus = new Set(data.assets.filter(({ kind }) => kind === 'ont').map(({ id }) => id));

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setPending(true);
    setFailure('');
    try {
      await requestInventory(`/customers/${customerId}/services`, { method: 'POST', body: JSON.stringify({
        code: form.get('code'), pppoe_login: form.get('login'), ont_port_id: Number(form.get('ont')),
      }) });
      formElement.reset();
      await onSaved();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível vincular o serviço.');
    } finally {
      setPending(false);
    }
  }

  return <details className="inv-record" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Serviços PPPoE · {services.length}</summary>
    {open && services.map((service) => {
      const port = data.ports.find(({ id }) => id === service.ont_port_id);
      return <p key={service.id}>{service.code}{service.catalog_code && ` · Catálogo: ${service.catalog_code}`} {port && `· ${portLabel(port, data)}`}</p>;
    })}
    {open && <form className="inv-form" onSubmit={create}>
      <label>Porta da ONU<select name="ont" defaultValue="" required>
        <option value="" disabled>Selecione a porta de entrada</option>
        {data.ports.filter((port) => onus.has(port.asset_id) && port.direction === 'in')
          .map((port) => <option key={port.id} value={port.id}>{portLabel(port, data)}</option>)}
      </select></label>
      <div className="inv-grid"><label>Código do serviço<input name="code" maxLength={80} required /></label>
        <label>Login PPPoE<input name="login" maxLength={180} required /></label></div>
      {failure && <p className="inv-error" role="alert">{failure}</p>}
      <button className="inv-secondary" type="submit" disabled={pending}>Vincular serviço</button>
    </form>}
  </details>;
}

function archiveEntityFor(kind: InventoryKind): DeletionTarget['entity'] | null {
  const table = inventoryTable(kind);
  return table === 'ports' ? null : table;
}

export function InventoryPanel({ data, loading, loadError, picking, mapPreviewOnly, canUndoImport, trace, onClose, onReload, onPick, onTrace, onCenter, onGeogridMap, onOpenPort, onOpenCable, onOpenBox, onOpenPop, registration, projectId, onProject }: Props) {
  const [tab, setTab] = useState<'register' | 'catalog' | 'links' | 'trace' | 'projects' | 'history' | 'migration'>('register');
  const [kind, setKind] = useState<InventoryKind>(registration?.kind ?? 'pop');
  const [query, setQuery] = useState('');
  const [form, setForm] = useState<{ record?: EditableRecord; geometry?: MapRegistration } | null>(registration ? { geometry: registration, record: registration.record } : null);
  const [customer, setCustomer] = useState('');
  const [service, setService] = useState('');
  const [pending, setPending] = useState(false);
  const [traceError, setTraceError] = useState('');
  const [saved, setSaved] = useState('');
  const [page, setPage] = useState(0);
  const [archiveTarget, setArchiveTarget] = useState<DeletionTarget | null>(null);
  const [registerNotice, setRegisterNotice] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    setRegisterNotice(null);
  }, [kind, query]);

  useEffect(() => {
    if (!registration) return;
    setTab('register');
    setKind(registration.kind);
    setForm({ geometry: registration, record: registration.record });
  }, [registration]);

  async function refresh() {
    onTrace(null);
    await onReload();
  }

  async function tracePath(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setTraceError('');
    onTrace(null);
    try {
      const answer = await requestInventory<Trace>(`/customers/${customer}/trace${service ? `?service_id=${service}` : ''}`);
      onTrace(answer);
    } catch (error) {
      setTraceError(error instanceof Error ? error.message : 'Não foi possível consultar o caminho.');
    } finally {
      setPending(false);
    }
  }

  const choice = query.trim().toLowerCase();
  const listing = data ? entries(data, kind).filter((record) => {
    if (!choice) return true;
    const label = 'code' in record ? `${record.code} ${record.name}` : portLabel(record, data);
    return `${label} ${record.catalog_code ?? ''}`.toLowerCase().includes(choice);
  }) : [];
  const total = Math.max(1, Math.ceil(listing.length / 25));
  const currentPage = Math.min(page, total - 1);
  const traceAssets = trace?.steps.filter((step, index) => index === 0 || trace.steps[index - 1].asset_id !== step.asset_id);

  return <aside className={`inventory-panel ${picking || mapPreviewOnly ? 'inventory-picking' : ''}`} aria-label="Inventário georreferenciado">
    <div className="inventory-head">
      <div className="inventory-heading-icon"><Layers3 size={20} /></div>
      <div><h2>Inventário FTTH</h2><p>Cadastro georreferenciado</p></div>
      <button type="button" className="plain-button" aria-label="Fechar inventário" onClick={onClose}><X size={20} /></button>
    </div>
    <nav className="inv-tabs" aria-label="Seções do inventário">
      <button type="button" aria-pressed={tab === 'register'} onClick={() => setTab('register')}><ClipboardList size={15} /> Cadastro</button>
      <button type="button" aria-pressed={tab === 'catalog'} onClick={() => setTab('catalog')}><BookOpen size={15} /> Catálogo</button>
      <button type="button" aria-pressed={tab === 'links'} onClick={() => setTab('links')}><GitBranch size={15} /> Conexões</button>
      <button type="button" aria-pressed={tab === 'trace'} onClick={() => setTab('trace')}><MapPinned size={15} /> Caminho óptico</button>
      <button type="button" aria-pressed={tab === 'projects'} onClick={() => setTab('projects')}>Projetos</button>
      <button type="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>Histórico</button>
      <button type="button" aria-pressed={tab === 'migration'} onClick={() => setTab('migration')}>Migração</button>
    </nav>
    <div className="inventory-body">
      {loading && !data && <p className="inv-muted" role="status">Carregando inventário…</p>}
      {loadError && <div className="inv-stack"><p className="inv-error" role="alert">{loadError}</p>
        <button type="button" className="inv-secondary" onClick={() => void onReload()}><RefreshCw size={15} /> Recarregar inventário</button>
      </div>}
      {data && tab === 'register' && (
        form ? <InventoryForm key={`${kind}-${form.record?.id ?? 'new'}-${form.geometry?.cableMode ?? ''}`} data={data} kind={kind} record={form.record} mapGeometry={form.geometry} projectId={projectId ?? undefined} onPick={onPick}
          onCancel={() => setForm(null)} onSaved={async (code) => { setForm(null); setSaved(code ? `Cadastro salvo. Código: ${code}.` : 'Cadastro salvo.'); await refresh(); }} />
          : <div className="inv-stack">
            <div className="inv-form">
              <label>Categoria<select value={kind} onChange={(event) => { setKind(event.target.value as InventoryKind); setQuery(''); setSaved(''); setPage(0); }}>
                {types.map((value) => <option value={value} key={value}>{inventoryTitles[value]}</option>)}
              </select></label>
              <label>Filtrar cadastros<input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder="Identificador, código de catálogo ou nome" /></label>
              <button type="button" className="inv-primary" onClick={() => { setSaved(''); setForm({}); }}><Plus size={16} /> Novo cadastro</button>
            </div>
            {registerNotice && <p className={registerNotice.error ? 'inv-error' : 'inv-success'} role="status">{registerNotice.text}</p>}
            {saved && <p role="status" className="inv-success">{saved}</p>}
            <h3 className="inv-section-title">{inventoryTitles[kind]} <span className="inv-count">{listing.length}</span></h3>
            {!listing.length && <p className="inv-muted">Sem cadastros nessa categoria ou filtro.</p>}
            {listing.slice(currentPage * 25, (currentPage + 1) * 25).map((record) => {
              const code = 'code' in record ? record.code : portLabel(record, data);
              const geometry = 'geometry' in record ? record.geometry : null;
              const occupancy = kind === 'cto' ? data.ctos.find(({ id }) => id === record.id) : undefined;
              const mount = 'mount_id' in record ? data.assets.find(({ id }) => id === record.mount_id) : undefined;
              const pop = 'site_id' in record ? data.sites.find(({ id }) => id === record.site_id) : undefined;
              return <article key={record.id} className="inv-record">
                <div className="inv-record-title"><strong>{code}</strong><div>
                  {geometry && <button className="plain-button" type="button" aria-label={`Localizar ${code}`} onClick={() => onCenter({
                    type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry }],
                  })}><Crosshair size={16} /></button>}
                  <button className="plain-button" type="button" aria-label={`Editar ${code}`} onClick={() => setForm({ record })}><Pencil size={16} /></button>
                  {'code' in record && archiveEntityFor(kind) && <button className="plain-button" type="button" aria-label={`Excluir ${code}`} title="Arquivar na lixeira"
                    onClick={() => {
                      const entity = archiveEntityFor(kind);
                      if (entity) setArchiveTarget({ entity, id: record.id, code, name: record.name || code });
                    }}><Trash2 size={14} /></button>}
                </div></div>
                {'name' in record && record.name !== code && <p>{record.name}</p>}
                {'geometry' in record && !geometry && <small role="status">Localização pendente · não exibido no mapa</small>}
                {kind === 'pop' && <button type="button" className="inv-secondary" onClick={() => onOpenPop(record.id)}>Abrir POP · {code}</button>}
                {record.catalog_code && <small>Código de catálogo: {record.catalog_code}</small>}
                {pop && <small>POP {pop.code}</small>}
                {mount && <small>Suporte {mount.code}</small>}
                {'pole_ids' in record && record.pole_ids.length > 0 && <small>
                  Postes {record.pole_ids.map((pole) => data.assets.find(({ id }) => id === pole)?.code).join(' → ')}
                </small>}
                {occupancy && <div className="inv-occupancy"><div><strong>{occupancy.occupied} {occupancy.occupied === 1 ? 'ocupada' : 'ocupadas'}</strong>
                  <span>{occupancy.available ?? '—'} {occupancy.available === 1 ? 'disponível' : 'disponíveis'} · {occupancy.registered} {occupancy.registered === 1 ? 'cadastrada' : 'cadastradas'}</span></div>
                  {occupancy.capacity && <progress value={occupancy.occupied} max={occupancy.capacity} aria-label={`Ocupação de ${code}`} />}
                </div>}
                {record.notes && <small className="inv-notes">{record.notes}</small>}
                {'pole_ids' in record && <>
                  <button type="button" className="inv-secondary" onClick={() => onOpenCable(record.id)}>Abrir diagrama · {code}</button>
                  <CableSheet data={data} record={record} onSaved={refresh} />
                </>}
                {'kind' in record && (record.kind === 'cto' || record.kind === 'splice') &&
                  <button type="button" className="inv-secondary" onClick={() => onOpenBox(record.id)}>Abrir esquema · {code}</button>}
                {'site_id' in record && <EquipmentSheet data={data} record={record} onOpenPort={onOpenPort} />}
                {Boolean(data.projects?.length) && !['pop', 'pon', 'optical'].includes(kind) &&
                  <AssignProject key={record.id} record={record} projects={data.projects ?? []} onSaved={refresh}
                    kind={inventoryTable(kind) as 'assets' | 'cables' | 'customers'} />}
                {kind === 'customer' && <CustomerServiceForm customerId={record.id} data={data} onSaved={refresh} />}
              </article>;
            })}
            <InventoryPages page={currentPage} total={total} onPage={setPage} />
          </div>
      )}
      {data && tab === 'projects' && <ProjectManager data={data} selected={projectId} onSelect={onProject} onSaved={refresh} />}
      {data && tab === 'history' && <InventoryHistory />}
      {data && tab === 'migration' && <GeogridImport pendingCtos={data.pending_ctos ?? []} poles={data.assets.filter(asset => asset.kind === 'pole')} onMap={onGeogridMap} onSaved={refresh} canUndo={canUndoImport} />}
      {data && tab === 'catalog' && <InventoryCatalog data={data} onSaved={onReload} />}
      {data && tab === 'links' && <InventoryConnections data={data} onSaved={refresh} />}
      {data && tab === 'trace' && <div className="inv-stack">
        <form className="inv-form" onSubmit={tracePath}>
          <label>Cliente<select required value={customer} onChange={(event) => {
            setCustomer(event.target.value); setService(''); onTrace(null); setTraceError('');
          }}>
            <option value="" disabled>Selecione um cliente</option>
            {data.customers.map(({ id, code, name }) => <option key={id} value={id}>{name} · {code}</option>)}
          </select></label>
          {customer && <label>Serviço<select value={service} onChange={(event) => { setService(event.target.value); onTrace(null); }}>
            <option value="">Primeiro serviço ativo</option>
            {data.services.filter((item) => item.active && item.customer_id === Number(customer))
              .map(({ id, code }) => <option key={id} value={id}>{code}</option>)}
          </select></label>}
          <button className="inv-primary" type="submit" disabled={pending || !customer}><MapPinned size={16} /> Rastrear caminho</button>
        </form>
        {traceError && <p className="inv-error" role="alert">{traceError}</p>}
        {trace && <>
          <p className={trace.complete ? 'inv-success' : 'inv-error'} role="status">
            {trace.complete ? `Caminho completo · ${trace.service}` : trace.steps.length ? 'Caminho parcial · a porta PON ainda não foi alcançada.' : 'Cliente sem serviço óptico ativo.'}
          </p>
          {traceAssets && traceAssets.length > 0 && <>
            <ol className="inv-trace">{traceAssets.map((step, index) => {
              const first = trace.steps.findIndex(({ port_id }) => port_id === step.port_id);
              const next = traceAssets[index + 1];
              const end = next ? trace.steps.findIndex(({ port_id }) => port_id === next.port_id) : trace.steps.length;
              const local = trace.steps.slice(first, end);
              const last = local.at(-1);
              const ports = local.map(({ port_label }) => port_label).join(' → ');
              return <li key={step.port_id}>
                <span>{inventoryTitles[step.asset_kind]}</span><strong>{step.asset_code}</strong><small>{ports}</small>
                {last?.next_kind && <small className="trace-splice">
                  {last.cable_code ? `${last.cable_code} · fibra ${last.strand}` : last.continuous ? 'Passagem sem corte' : linkTitles[last.next_kind]}
                </small>}
              </li>;
            })}<li><span>Cliente · vínculo PPPoE</span><strong>{trace.customer.name}</strong><small>{trace.customer.code}</small></li></ol>
            <button className="inv-secondary" type="button" onClick={() => onCenter(traceGeometry(trace))}><Crosshair size={16} /> Ver caminho no mapa</button>
          </>}
        </>}
      </div>}
    </div>
    {data && <footer className="inv-footer"><button className="inv-secondary" type="button" onClick={() => downloadDocumentation(data)}>
      <FileDown size={16} /> Exportar documentação
    </button></footer>}
    {archiveTarget && <ArchiveDialog target={archiveTarget} onClose={() => setArchiveTarget(null)} onArchived={() => {
      setArchiveTarget(null);
      setRegisterNotice({ text: 'Registro arquivado na lixeira.' });
      void refresh();
    }} />}
  </aside>;
}
