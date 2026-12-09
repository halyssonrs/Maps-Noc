import { useCallback, useEffect, useState, type FormEvent } from 'react';

type User = { id: number; username: string; role: 'admin' | 'viewer' | 'operator'; active: boolean };
type UsersPage = { users: User[]; next: number | null; admin_count: number; admin_limit: number };
const endpoint = '/api/v1/auth/users';
const roleNames = { admin: 'Administrador', viewer: 'Somente leitura', operator: 'Operador' };

export function UsersPanel() {
  const [after, setAfter] = useState(0);
  const [page, setPage] = useState<UsersPage | null>(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [role, setRole] = useState<'admin' | 'viewer'>('viewer');
  const adminFull = page !== null && page.admin_count >= page.admin_limit;

  const load = useCallback(async (signal: AbortSignal) => {
    setLoadError('');
    setPage(null);
    try {
      const response = await fetch(`${endpoint}?after=${after}`, { signal });
      if (!response.ok) throw new Error();
      const data = await response.json() as UsersPage;
      if (!signal.aborted) setPage(data);
    } catch {
      if (!signal.aborted) setLoadError('Não foi possível listar os usuários.');
    }
  }, [after]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, reload]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const username = String(values.get('username')).trim().toLowerCase();
    const password = String(values.get('password'));
    setActionError('');
    setNotice('');
    if (password !== values.get('confirmation')) {
      setActionError('As senhas não coincidem.');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, role: values.get('role') }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 409) {
        const data = await response.json();
        if (data.detail?.code === 'admin_limit') {
          setActionError('Limite de três administradores atingido. Cadastre como leitura ou libere uma vaga.');
          setReload(value => value + 1);
        } else {
          setActionError('Esse nome de usuário já está em uso.');
        }
      }
      else if (response.status === 401 || response.status === 403) setActionError('Sua sessão não permite cadastrar usuários. Entre novamente.');
      else if (response.status === 422) setActionError('Confira o nome, o perfil e o tamanho da senha.');
      else if (!response.ok) setActionError('Cadastro indisponível. Confira se a instalação está atualizada.');
      else {
        setNotice(`Usuário ${username} cadastrado.`);
        setAfter(0);
        setReload(value => value + 1);
      }
    } catch {
      setActionError('Não foi possível confirmar o cadastro. Atualize a lista antes de tentar de novo.');
    } finally {
      form.reset();
      setRole('viewer');
      setBusy(false);
    }
  }

  return <main className="ops-card inv-stack">
    <h1>Usuários</h1>
    <p>Cadastre contas individuais para o Maps NOC.</p>
    {page && <p aria-live="polite"><strong>Administradores: {page.admin_count}/{page.admin_limit}</strong>
      {adminFull && ' · Limite atingido. Cadastro de leitura disponível.'}</p>}
    <form className="inv-form" onSubmit={event => void create(event)}>
      <label>Login<input name="username" autoComplete="off" required minLength={3} maxLength={64}
        pattern={'[a-zA-Z0-9][a-zA-Z0-9._\\-]{2,63}'} /></label>
      <label>Perfil<select name="role" value={adminFull ? 'viewer' : role}
        onChange={event => setRole(event.currentTarget.value === 'admin' ? 'admin' : 'viewer')}>
        <option value="viewer">Somente leitura</option>
        <option value="admin" disabled={adminFull}>Administrador</option>
      </select></label>
      <p><strong>Somente leitura:</strong> resumo do monitoramento, sem edição ou dados de assinantes.
        {' '}<strong>Administrador:</strong> gestão do sistema e das contas.</p>
      <label>Senha<input name="password" type="password" autoComplete="new-password"
        required minLength={14} maxLength={256} /></label>
      <label>Confirme a senha<input name="confirmation" type="password" autoComplete="new-password"
        required minLength={14} maxLength={256} /></label>
      <small>Use pelo menos 14 caracteres. A senha não aparece na lista.</small>
      {actionError && <p className="inv-error" role="alert">{actionError}</p>}
      {notice && <p role="status">{notice}</p>}
      <button className="inv-secondary" type="submit" disabled={busy}>Cadastrar usuário</button>
    </form>
    <section className="inv-stack" aria-label="Contas cadastradas">
      <h2>Contas cadastradas</h2>
      {loadError && <p className="inv-error" role="alert">{loadError}</p>}
      {!page && !loadError && <p role="status">Carregando usuários…</p>}
      {page?.users.length === 0 && <p>Nenhuma conta nesta página.</p>}
      {page?.users.map(user => <article className="inv-record" key={user.id}>
        <strong>{user.username}</strong>
        <p>{roleNames[user.role]} · {user.active ? 'Ativo' : 'Inativo'}</p>
      </article>)}
      <div className="inv-tabs">
        <button disabled={!after} onClick={() => setAfter(0)}>Primeira página</button>
        <button disabled={!page?.next} onClick={() => { if (page?.next) setAfter(page.next); }}>Próxima página</button>
        <button onClick={() => setReload(value => value + 1)}>Atualizar lista</button>
      </div>
    </section>
  </main>;
}
