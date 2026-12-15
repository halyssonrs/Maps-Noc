import { useEffect, useState, type FormEvent } from 'react';

type MfaStatus = { available: boolean; enrolled: boolean; required: boolean };
type Setup = { setup_token: string; secret: string; otpauth_uri: string };
const base = '/api/v1/auth/mfa';

async function mfaRequest<T>(path: string, signal: AbortSignal, body?: object): Promise<T> {
  const response = await fetch(base + path, {
    signal, cache: 'no-store',
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (response.status === 429) throw new Error('Muitas tentativas. Aguarde alguns minutos.');
  if (response.status === 401) throw new Error('Senha ou código inválido, ou sessão expirada.');
  if (response.status === 409 || response.status === 410) throw new Error('A configuração mudou ou expirou. Atualize a tela e comece novamente.');
  if (!response.ok) throw new Error('A configuração de dois fatores está indisponível.');
  return await response.json() as T;
}

export function MfaEnrollment() {
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    mfaRequest<MfaStatus>('/status', AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]))
      .then(setStatus)
      .catch(() => { if (!controller.signal.aborted) setError('Não foi possível verificar a configuração de dois fatores.'); });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const password = String(fields.get('password'));
    const otp = String(fields.get('otp') ?? '').trim();
    form.reset();
    setBusy(true);
    setError('');
    try {
      if (!setup) {
        setSetup(await mfaRequest<Setup>('/setup', AbortSignal.timeout(10_000), { password }));
      } else {
        const result = await mfaRequest<{ recovery_codes: string[] }>('/confirm', AbortSignal.timeout(10_000),
          { password, otp, setup_token: setup.setup_token });
        setCodes(result.recovery_codes);
        setSetup(null);
        setStatus(current => current && { ...current, enrolled: true });
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível confirmar a configuração.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="inv-stack" aria-labelledby="mfa-title">
    <h2 id="mfa-title">Autenticação em dois fatores</h2>
    {error && <p className="inv-error" role="alert">{error}</p>}
    {!status && !error && <p role="status">Verificando configuração…</p>}
    {status?.enrolled && <p>Autenticador configurado{status.required ? ' e obrigatório' : ''} para esta conta.</p>}
    {status && !status.available && !status.enrolled && <p>A configuração do autenticador ainda não foi habilitada nesta instalação.</p>}
    {status?.available && !status.enrolled && <form className="inv-form" onSubmit={event => void submit(event)}>
      {setup && <>
        <p>Adicione uma conta baseada em tempo no aplicativo autenticador, usando a chave abaixo. Não compartilhe esta chave.</p>
        <label>Chave do autenticador<input type="text" readOnly value={setup.secret}
          autoComplete="off" spellCheck={false} onFocus={event => event.currentTarget.select()} /></label>
        {setup.otpauth_uri.startsWith('otpauth://totp/') && <p><a href={setup.otpauth_uri} rel="noreferrer">Abrir no aplicativo autenticador</a></p>}
        <label>Código de seis dígitos<input name="otp" required minLength={6} maxLength={6}
          pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code" /></label>
      </>}
      <label>Senha atual<input type="password" name="password" required maxLength={256} autoComplete="current-password" /></label>
      <div className="inv-tabs">
        <button type="submit" disabled={busy}>{setup ? 'Ativar dois fatores' : 'Configurar autenticador'}</button>
        {setup && <button type="button" disabled={busy} onClick={() => { setSetup(null); setError(''); }}>Cancelar configuração</button>}
      </div>
    </form>}
    {!!codes.length && <section className="inv-stack" aria-labelledby="mfa-recovery-title">
      <h3 id="mfa-recovery-title">Códigos de recuperação</h3>
      <p>Guarde estes códigos em um local seguro, de preferência offline. Cada código funciona uma única vez. Ao sair desta tela, eles não serão exibidos novamente.</p>
      <ul>{codes.map(code => <li key={code}><code>{code}</code></li>)}</ul>
      <button type="button" className="inv-secondary" onClick={() => setCodes([])}>Já guardei os códigos</button>
    </section>}
  </section>;
}
