import { useEffect, useState, type ReactNode } from 'react';
import { RotateCcw, Trash2, X } from 'lucide-react';
import {
  archiveEntity, entityLabel, permanentEntity, requestDeletionDetails, requestTrash,
  restoreEntity, type DeletionDetails, type DeletableEntity, type DeletionTarget, type TrashItem,
} from './deletion';

export type { DeletableEntity, DeletionTarget } from './deletion';

function useDeletionDetails(target: DeletionTarget) {
  const [result, setResult] = useState<{ key: string; data: DeletionDetails } | null>(null);
  const key = `${target.entity}:${target.id}`;
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setError('');
    requestDeletionDetails(target.entity, target.id)
      .then((result) => { if (active) setResult({ key, data: result }); })
      .catch((failure: unknown) => {
        if (active) setError(failure instanceof Error ? failure.message : 'Não foi possível consultar as dependências.');
      });
    return () => { active = false; };
  }, [key, target.entity, target.id]);
  return { data: result?.key === key ? result.data : null, error };
}

export function Modal({ title, children, onClose, wide = false }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean;
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) { if (event.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className={`modal-card ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
      <header className="modal-head">
        <div><strong>{title}</strong><span>Operação registrada no histórico de auditoria.</span></div>
        <button type="button" className="plain-button" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
      </header>
      {children}
    </section>
  </div>;
}

function archiveInstruction(dependency: string, target: DeletableEntity) {
  if (dependency === 'asset') {
    if (target === 'sites') return 'Edite o equipamento e escolha outro POP, ou arquive-o primeiro se não for mais usado.';
    if (target === 'equipment-templates') return 'Revise o modelo usado pelo equipamento. Se o equipamento estiver desativado, arquive-o primeiro.';
    return 'Edite o equipamento e troque o suporte, ou arquive-o primeiro se não for mais usado.';
  }
  if (dependency === 'cable') return target === 'cable-templates'
    ? 'Revise o modelo usado pelo cabo. Se o cabo estiver desativado, arquive-o primeiro.'
    : 'Edite o cabo e altere o ponto ou a terminação vinculada; se for um cabo desativado, arquive-o primeiro.';
  if (dependency === 'link') return 'Revise esta ligação ou emenda em Conexões antes de arquivar.';
  if (dependency === 'gis_project') return 'Revise o POP deste projeto GIS ou arquive o projeto primeiro.';
  return 'Revise este vínculo antes de arquivar o item.';
}

function DependencyList({ data, permanent = false }: { data: DeletionDetails; permanent?: boolean }) {
  const items = permanent ? data.dependencies.filter((item) => item.permanent_blocking) :
    data.dependencies.filter((item) => !item.owned).sort((a, b) => Number(b.blocking) - Number(a.blocking));
  if (!items.length) return <p className="inv-success">Nenhuma dependência bloqueante.</p>;
  return <div className="dependency-list">
    {items.map((item) => <div className="dependency-row" key={`${item.entity}-${item.id}-${item.relation}`}>
      <span><strong>{item.code ?? item.name ?? 'Item'}</strong><small>{item.relation}</small>
        {!permanent && item.blocking && <small>{archiveInstruction(item.entity, data.entity)}</small>}</span>
      <span className={permanent || item.blocking ? 'tech-in-use' : 'tech-connected'}>
        {permanent ? 'Bloqueia exclusão definitiva' : item.blocking ? 'Bloqueia arquivamento' :
          item.permanent_blocking ? 'Pode arquivar; impede a definitiva' : 'Não bloqueia'}
      </span>
    </div>)}
  </div>;
}

export function ArchiveDialog({ target, onClose, onArchived }: {
  target: DeletionTarget; onClose: () => void; onArchived: () => void;
}) {
  const { data, error } = useDeletionDetails(target);
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  async function archive() {
    if (!data || data.blocking || busy) return;
    setBusy(true);
    setActionError('');
    try {
      await archiveEntity(target.entity, target.id);
      onArchived();
      onClose();
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : 'Não foi possível arquivar o registro.');
    } finally {
      setBusy(false);
    }
  }
  return <Modal title={`Arquivar ${entityLabel(target.entity)} ${target.code}`} onClose={onClose}>
    <div className="modal-body">
      <p className="modal-lead"><strong>{target.name}</strong><br />O registro vai para a lixeira, onde pode ser restaurado. A exclusão definitiva é uma etapa separada e exige administrador.</p>
      {(actionError || error) && <p className="inv-error" role="alert">{actionError || error}</p>}
      {!data && !error && <p role="status">Consultando dependências…</p>}
      {data && <>
        <div className="modal-section-title">Dependências</div>
        <DependencyList data={data} />
        {data.owned.length > 0 && <>
          <div className="modal-section-title">Removidos somente na exclusão definitiva</div>
          <div className="dependency-list">
            {data.owned.map((item) => <div className="dependency-row" key={`owned-${item.entity}-${item.id}`}>
              <span><strong>{item.code}</strong><small>{item.relation}</small></span><span className="tech-connected">próprio</span>
            </div>)}
          </div>
        </>}
        {data.blocking && <p className="inv-error" role="alert">Arquivamento bloqueado por {data.dependencies.filter(item => item.blocking).length} vínculo(s) ativo(s). Siga a orientação de cada item acima. Nenhum item foi alterado.</p>}
      </>}
    </div>
    <footer className="modal-actions">
      <button type="button" className="inv-secondary" onClick={onClose}>Cancelar</button>
      <button type="button" className="inv-danger" onClick={() => void archive()} disabled={!data || data.blocking || busy}>
        <Trash2 size={15} /> {busy ? 'Arquivando…' : 'Arquivar na lixeira'}
      </button>
    </footer>
  </Modal>;
}

export function PermanentDialog({ target, role, onClose, onDone }: {
  target: DeletionTarget; role?: 'admin' | 'operator' | 'viewer'; onClose: () => void; onDone: () => void;
}) {
  const { data, error } = useDeletionDetails(target);
  const [actionError, setActionError] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const canDelete = role === 'admin' && Boolean(data) && !data?.permanent_blocking && confirm === data?.code;
  async function remove() {
    if (!canDelete || !data || busy) return;
    setBusy(true);
    setActionError('');
    try {
      await permanentEntity(target.entity, target.id, data.code);
      onDone();
      onClose();
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : 'Não foi possível excluir definitivamente.');
    } finally {
      setBusy(false);
    }
  }
  return <Modal title={`Excluir definitivamente ${entityLabel(target.entity)}`} onClose={onClose} wide>
    <div className="modal-body">
      <p className="modal-lead">Esta ação <strong>não pode ser desfeita</strong> e remove o registro do inventário. Sistemas externos (Zabbix, NetBox) não são excluídos.</p>
      {(actionError || error) && <p className="inv-error" role="alert">{actionError || error}</p>}
      {role !== 'admin' && <p className="inv-error">Somente administradores podem excluir definitivamente.</p>}
      {!data && !error && <p role="status">Consultando dependências…</p>}
      {data && <>
        <div className="modal-section-title">Dependências da exclusão definitiva</div>
        <DependencyList data={data} permanent />
        {data.permanent_blocking && <p className="inv-error">Existem dependências que permanecem depois do arquivamento. Resolva-as antes da exclusão definitiva.</p>}
      </>}
      <label className="modal-confirm">Digite <code>{data?.code ?? target.code}</code> para confirmar
        <input value={confirm} onChange={(event) => setConfirm(event.target.value.trim())}
          placeholder={data?.code ?? target.code} autoComplete="off" />
      </label>
    </div>
    <footer className="modal-actions">
      <button type="button" className="inv-secondary" onClick={onClose}>Cancelar</button>
      <button type="button" className="inv-danger" onClick={() => void remove()} disabled={!canDelete || busy}>
        <Trash2 size={15} /> {busy ? 'Excluindo…' : 'Excluir definitivamente'}
      </button>
    </footer>
  </Modal>;
}

export function TrashPanel({ role, onClose, onChanged }: {
  role?: 'admin' | 'operator' | 'viewer'; onClose: () => void; onChanged: () => void;
}) {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [permanent, setPermanent] = useState<DeletionTarget | null>(null);
  const canPermanent = role === 'admin' || role === undefined;

  async function load() {
    setLoading(true);
    setError('');
    try {
      setItems(await requestTrash());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível carregar a lixeira.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function restore(item: TrashItem) {
    setBusyId(item.id);
    setMessage(null);
    try {
      await restoreEntity(item.entity, item.id);
      setMessage({ text: `${item.code} restaurado.` });
      await load();
      onChanged();
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'Não foi possível restaurar.', error: true });
    } finally {
      setBusyId(null);
    }
  }

  return <Modal title="Lixeira do inventário" onClose={onClose} wide>
    <div className="modal-body">
      <p className="modal-lead">Registros arquivados ficam aqui por prazo operacional. A restauração desfaz o arquivamento; a exclusão definitiva exige administrador e confirmação do código.</p>
      {message && <p className={message.error ? 'inv-error' : 'inv-success'} role="status">{message.text}</p>}
      {error && <p className="inv-error" role="alert">{error} <button type="button" className="plain-button" onClick={() => void load()}>Tentar novamente</button></p>}
      {loading && <p role="status">Carregando lixeira…</p>}
      {!loading && !error && items.length === 0 && <p className="inv-muted">A lixeira está vazia.</p>}
      <div className="trash-list">
        {items.map((item) => <div className="trash-item" key={`${item.entity}-${item.id}`}>
          <span className="trash-icon"><Trash2 size={16} /></span>
          <span className="trash-main">
            <strong>{item.code}</strong>
            <small>{entityLabel(item.entity)} · {item.name} · {new Date(item.deleted_at).toLocaleString('pt-BR')}</small>
          </span>
          <span className="trash-actions">
            <button type="button" className="inv-secondary" disabled={busyId === item.id} onClick={() => void restore(item)}>
              <RotateCcw size={14} /> {busyId === item.id ? 'Restaurando…' : 'Restaurar'}
            </button>
            {canPermanent && <button type="button" className="inv-danger-ghost" onClick={() => setPermanent({ entity: item.entity, id: item.id, code: item.code, name: item.name })}>
              <Trash2 size={14} /> Excluir definitivo
            </button>}
          </span>
        </div>)}
      </div>
    </div>
    <footer className="modal-actions"><button type="button" className="inv-secondary" onClick={onClose}>Fechar</button></footer>
    {permanent && <PermanentDialog target={permanent} role={canPermanent ? 'admin' : role} onClose={() => setPermanent(null)}
      onDone={() => { setMessage({ text: 'Registro excluído definitivamente.' }); void load(); onChanged(); }} />}
  </Modal>;
}