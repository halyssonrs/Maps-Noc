import { useEffect, useState, type FormEvent } from 'react';
import { requestInventory, type GisProject, type Inventory } from './inventory';

type Revision = {
  id: number; changed_at: string; entity: string; record_id: number; actor: string | null;
  operation: 'INSERT' | 'UPDATE' | 'DELETE'; fields: string[];
};
type RevisionPage = { events: Revision[]; next: number | null };
const operationNames = { INSERT: 'Criação', UPDATE: 'Edição', DELETE: 'Remoção' };
const entities: Record<string, string> = {
  gis_project: 'Projeto', site: 'POP', asset: 'Equipamento', port: 'Porta', cable: 'Cabo',
  fiber: 'Fibra', customer: 'Cliente', access_service: 'Serviço', optical_edge: 'Conexão',
  equipment_template: 'Modelo de equipamento', cable_template: 'Modelo de cabo',
};

export function InventoryHistory() {
  const [entity, setEntity] = useState('');
  const [before, setBefore] = useState<number | null>(null);
  const [page, setPage] = useState<RevisionPage | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams();
    if (entity) query.set('entity', entity);
    if (before) query.set('before', String(before));
    setPage(null);
    setError('');
    requestInventory<RevisionPage>('/history?' + query, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(() => { if (!controller.signal.aborted) setError('Histórico indisponível.'); });
    return () => controller.abort();
  }, [entity, before]);
  return <section className="inv-stack" aria-label="Histórico do inventário">
    <div className="inv-form"><label>Tipo de elemento<select value={entity} onChange={event => { setEntity(event.target.value); setBefore(null); }}>
      <option value="">Todos</option>{Object.entries(entities).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label></div>
    {error && <p className="inv-error" role="alert">{error}</p>}
    {!page && !error && <p role="status">Consultando alterações…</p>}
    {page?.events.length === 0 && <p>Nenhuma alteração registrada.</p>}
    {page?.events.map(event => <article className="inv-record" key={event.id}>
      <strong>{operationNames[event.operation]} · {entities[event.entity]} #{event.record_id}</strong>
      <p>{new Date(event.changed_at).toLocaleString('pt-BR')} · {event.actor ?? 'Sessão local ou sistema'}</p>
      <small>Campos · {event.fields.join(', ')}</small>
    </article>)}
    {(before !== null || page?.next) && <div className="inv-tabs">
      <button disabled={before === null} onClick={() => setBefore(null)}>Mais recentes</button>
      <button disabled={!page?.next} onClick={() => setBefore(page?.next ?? null)}>Mais antigas</button>
    </div>}
  </section>;
}

export function ProjectManager({ data, selected, onSelect, onSaved }: {
  data: Inventory; selected: number | null; onSelect: (id: number | null) => void; onSaved: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<GisProject | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState('');
  const projects = data.projects ?? [];
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const payload = { name: values.get('name'), city: values.get('city'), region: values.get('region'),
      site_id: Number(values.get('site')), archived: values.has('archived') };
    setSaving(true);
    setError('');
    try {
      await requestInventory(editing ? `/projects/${editing.id}` : '/projects', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify(editing ? payload : { ...payload, code: values.get('code') }),
      });
      setEditing(null);
      form.reset();
      await onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'O projeto não pôde ser salvo.');
    } finally {
      setSaving(false);
    }
  }

  return <section className="inv-stack" aria-label="Projetos GIS">
    <form className="inv-form" key={editing?.id ?? 'new'} onSubmit={event => void save(event)}>
      <h3>{editing ? `Editar ${editing.code}` : 'Novo projeto'}</h3>
      {!editing && <label>Código do projeto<input name="code" required maxLength={80} /></label>}
      <label>Nome do projeto<input name="name" required maxLength={180} defaultValue={editing?.name} /></label>
      <div className="inv-grid">
        <label>Cidade do projeto<input name="city" required maxLength={180} defaultValue={editing?.city} /></label>
        <label>Região do projeto<input name="region" required maxLength={180} defaultValue={editing?.region} /></label>
      </div>
      <label>POP do projeto<select name="site" required defaultValue={editing?.site_id ?? ''}>
        <option value="" disabled>Selecione um POP</option>
        {data.sites.map(site => <option key={site.id} value={site.id}>{site.code}</option>)}
      </select></label>
      {editing && <label><span>Arquivado</span><input type="checkbox" name="archived" defaultChecked={editing.archived} /></label>}
      {error && <p className="inv-error" role="alert">{error}</p>}
      <button className="inv-secondary" disabled={saving || !data.sites.length}>Salvar projeto</button>
      {editing && <button className="inv-secondary" type="button" disabled={saving} onClick={() => setEditing(null)}>Cancelar edição</button>}
    </form>
    <div className="inv-form">
      <label>Filtrar projetos<input value={filter} onChange={event => setFilter(event.target.value)} placeholder="Cidade, região, POP ou projeto" /></label>
      <button type="button" className="inv-secondary" disabled={selected === null} onClick={() => onSelect(null)}>Mostrar toda a rede</button>
    </div>
    {projects.filter(project => {
      const site = data.sites.find(row => row.id === project.site_id);
      return [project.code, project.name, project.city, project.region, site?.code].join(' ').toLowerCase().includes(filter.toLowerCase().trim());
    }).map(project => <article className="inv-record" key={project.id}>
      <strong>{project.code} · {project.name}</strong>
      <p>{project.city} · {project.region} · {data.sites.find(site => site.id === project.site_id)?.code}</p>
      {project.archived && <small>Arquivado</small>}
      <div className="inv-tabs">
        <button type="button" aria-pressed={selected === project.id} onClick={() => onSelect(project.id)}>Exibir no mapa</button>
        <button type="button" disabled={saving} onClick={() => { setEditing(project); setError(''); }}>Editar projeto</button>
      </div>
    </article>)}
  </section>;
}

export function AssignProject({ kind, record, projects, onSaved }: {
  kind: 'assets' | 'cables' | 'customers'; record: { id: number; project_id?: number | null };
  projects: GisProject[]; onSaved: () => Promise<void>;
}) {
  const [id, setId] = useState(String(record.project_id ?? ''));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  return <div className="inv-form">
    <label>Projeto do elemento<select value={id} onChange={event => { setId(event.target.value); setMessage(''); }}>
      <option value="">Sem projeto</option>
      {projects.filter(project => !project.archived || project.id === record.project_id)
        .map(project => <option key={project.id} value={project.id}>{project.code}</option>)}
    </select></label>
    <button type="button" className="inv-secondary" disabled={busy || id === String(record.project_id ?? '')} onClick={async () => {
      setBusy(true);
      try {
        await requestInventory(`/projects/assignment/${kind}/${record.id}`, {
          method: 'PUT', body: JSON.stringify({ project_id: id ? Number(id) : null }),
        });
        await onSaved();
        setMessage('Projeto atualizado.');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Falha ao atualizar o projeto.');
      } finally {
        setBusy(false);
      }
    }}>Vincular ao projeto</button>
    {message && <p role="status">{message}</p>}
  </div>;
}
