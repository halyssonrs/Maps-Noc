import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { LogOut, Network, ScrollText, Users, ShieldCheck } from 'lucide-react';
import { App } from './App';
import { UsersPanel } from './users/UsersPanel';
import { SecurityCenter } from './users/SecurityCenter';
import { stateLabels, type EquipmentState } from './monitoring';

type Account = { username: string; role: 'admin' | 'operator' | 'viewer' };
type Summary = { states: Partial<Record<EquipmentState, number>>; last_success: number | null; collection_failed: boolean };
type Event = { id: number; happened_at: string; username: string | null; action: string; outcome: string; request_id: string };
type AuditPage = { events: Event[]; next: number | null };

const roles = { admin: 'Administrador', operator: 'Operador', viewer: 'Consulta' };
const base = '/api/v1/auth';
const date = (value: string | number) => new Date(value).toLocaleString('pt-BR');

function AuditLog() {
  const [before, setBefore] = useState<number | null>(null);
  const [data, setData] = useState<AuditPage | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError('');
    fetch(base + '/audit' + (before === null ? '' : `?before=${before}`), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        setData(await response.json());
      })
      .catch(() => { if (!controller.signal.aborted) setError('Auditoria indisponível.'); });
    return () => controller.abort();
  }, [before]);
  return <main className="ops-card inv-stack">
    <h1>Auditoria</h1>
    {error && <p className="inv-error" role="alert">{error}</p>}
    {!data && !error && <p role="status">Consultando eventos…</p>}
    {data?.events.map(event => <article key={event.id} className="inv-record">
      <strong>{event.action} · {event.outcome}</strong>
      <p>{date(event.happened_at)} · {event.username ?? 'Sistema ou sessão anônima'}</p>
      <small>Requisição {event.request_id}</small>
    </article>)}
    <div className="inv-tabs">
      <button disabled={before === null} onClick={() => setBefore(null)}>Mais recentes</button>
      <button disabled={!data?.next} onClick={() => setBefore(data?.next ?? null)}>Mais antigos</button>
    </div>
  </main>;
}

function Overview() {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(base + '/overview', { signal: controller.signal });
        if (!response.ok) throw new Error();
        const summary = await response.json() as Summary;
        if (!controller.signal.aborted) { setData(summary); setError(false); }
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    const timer = window.setInterval(load, 15_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, []);
  return <main className="ops-card inv-stack">
    <h1>Resumo do monitoramento</h1>
    {error && <p className="inv-error" role="alert">Monitoramento indisponível.</p>}
    {!data && !error && <p role="status">Consultando monitoramento…</p>}
    {data && !error && <>
      <p>{data.last_success ? `Última coleta em ${date(data.last_success * 1000)}` : 'Aguardando coleta do Zabbix.'}</p>
      {data.collection_failed && <p className="inv-error">A última tentativa de coleta falhou.</p>}
      {Object.entries(stateLabels).map(([state, label]) => <div className="inv-record inv-record-title" key={state}>
        <strong>{label}</strong><span>{data.states[state as EquipmentState] ?? 0}</span>
      </div>)}
    </>}
  </main>;
}

export function SecureApp() {
  const [account, setAccount] = useState<Account | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [factorRequired, setFactorRequired] = useState(false);
  const [section, setSection] = useState<'map' | 'audit' | 'users' | 'security'>('map');

  const sessionRevision = useRef(0);
  const check = useCallback(async () => {
    const revision = ++sessionRevision.current;
    try {
      const response = await fetch(base + '/session', { signal: AbortSignal.timeout(6500) });
      if (revision !== sessionRevision.current) return;
      if (response.ok) {
        const current = await response.json();
        if (revision === sessionRevision.current) { setAccount(current); setError(''); }
      } else if (response.status === 401) {
        setAccount(null);
        setSection('map');
      } else {
        throw new Error();
      }
    } catch {
      if (revision !== sessionRevision.current) return;
      setAccount(null);
      setError('A autenticação está indisponível.');
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void check();
    const timer = window.setInterval(check, 30_000);
    const focus = () => { void check(); };
    window.addEventListener('focus', focus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', focus); };
  }, [check]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const credentials = new FormData(form);
    const otp = String(credentials.get('otp') ?? '').trim();
    let keepCredentials = false;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(base + '/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: String(credentials.get('username')).trim().toLowerCase(), password: credentials.get('password'), ...(otp ? { otp } : {}) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        sessionRevision.current++;
        setAccount(await response.json());
        setFactorRequired(false);
      } else if (response.status === 401 || response.status === 403) {
        const failure = await response.json().catch(() => ({}));
        if (response.status === 401 && failure.detail?.code === 'mfa_required') {
          keepCredentials = true;
          setFactorRequired(true);
          setError(otp ? 'Código inválido ou já utilizado. Tente outro código.' : '');
        } else if (response.status === 403 && failure.detail?.code === 'mfa_enrollment_required') {
          setFactorRequired(false);
          setError('A autenticação em dois fatores ainda não foi configurada para esta conta. Procure o responsável pelo Maps NOC.');
        } else {
          setFactorRequired(false);
          setError('Credenciais inválidas.');
        }
      } else if (response.status === 429) setError('Muitas tentativas. Aguarde alguns minutos.');
      else if (response.status === 422) setError('Credenciais inválidas.');
      else setError('A autenticação está indisponível.');
    } catch {
      setError('A autenticação está indisponível.');
    } finally {
      if (!keepCredentials) form.reset();
      else {
        const field = form.elements.namedItem('otp');
        if (field instanceof HTMLInputElement) { field.value = ''; field.focus(); }
      }
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(base + '/logout', { method: 'POST', signal: AbortSignal.timeout(6500) });
      if (!response.ok && response.status !== 401) throw new Error();
      sessionRevision.current++;
      setAccount(null);
      setSection('map');
    } catch {
      setError('Falha ao encerrar a sessão. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  if (!ready || !account) {
    return <main className="ops-login">
      <section className="ops-card inv-stack">
        <div className="brand-mark"><Network size={23} /></div>
        <h1>SOUL Maps NOC</h1>
        {!ready ? <p role="status">Verificando sessão…</p> :
          <form className="inv-form" onSubmit={event => void login(event)}>
            <label>Usuário<input name="username" autoComplete="username" required maxLength={64} /></label>
            <label>Senha<input name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
            {factorRequired && <>
              <p>Confirme com o código do aplicativo autenticador ou um código de recuperação.</p>
              <label>Código de autenticação<input name="otp" type="text" autoComplete="one-time-code"
                autoCapitalize="off" spellCheck={false} maxLength={64} required autoFocus /></label>
            </>}
            {error && <p className="inv-error" role="alert">{error}</p>}
            <button className="inv-secondary" disabled={busy}>Entrar</button>
          </form>}
      </section>
    </main>;
  }
  return <div className="ops-shell">
    <header className="ops-bar">
      <span><strong>{account.username}</strong> · {roles[account.role]}</span>
      <div className="inv-tabs">
        {account.role === 'admin' && <>
          <button aria-pressed={section === 'users'} onClick={() => setSection(section === 'users' ? 'map' : 'users')}><Users size={15} />{section === 'users' ? 'Voltar ao mapa' : 'Usuários'}</button>
          <button aria-pressed={section === 'security'} onClick={() => setSection(section === 'security' ? 'map' : 'security')}><ShieldCheck size={15}/>{section === 'security' ? 'Voltar ao mapa' : 'Segurança'}</button>
          <button aria-pressed={section === 'audit'} onClick={() => setSection(section === 'audit' ? 'map' : 'audit')}><ScrollText size={15} />{section === 'audit' ? 'Voltar ao mapa' : 'Auditoria'}</button>
        </>}
        <button disabled={busy} onClick={() => void logout()}><LogOut size={15} /> Sair</button>
      </div>
    </header>
    {error && <p className="inv-error" role="alert">{error}</p>}
    {account.role === 'viewer' ? <Overview /> :
      account.role === 'admin' && section === 'users' ? <UsersPanel /> :
      account.role === 'admin' && section === 'audit' ? <AuditLog /> :
      account.role === 'admin' && section === 'security' ? <SecurityCenter /> : <App role={account.role} />}
  </div>;
}
