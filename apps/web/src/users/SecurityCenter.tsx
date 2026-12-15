import { useEffect, useState } from 'react';
import { ShieldCheck, RefreshCw, UserRoundX } from 'lucide-react';
import { MfaEnrollment } from './MfaEnrollment';

const endpoint = '/api/v1/auth/security';
type Session = { id: string; username: string; role: string; current: boolean; created_at: string; expires_at: string };
type Event = { id: number; happened_at: string; username: string | null; action: string; outcome: string };
type Overview = { sessions: Session[]; next: string | null; events: Event[] };
export type Credentials = { password: string; otp: string };
export const emptyCredentials = (): Credentials => ({ password: '', otp: '' });

export function ReauthFields({value, onChange, disabled=false}: {
  value: Credentials; onChange: (value: Credentials)=>void; disabled?: boolean;
}) {
  return <fieldset className="inv-form security-verification" disabled={disabled}>
    <legend>Confirme sua identidade</legend>
    <label>Senha atual<input type="password" autoComplete="current-password" maxLength={256}
      value={value.password} onChange={e=>onChange({...value,password:e.target.value})}/></label>
    <label>Código 2FA ou recuperação (se configurado)<input type="password" autoComplete="one-time-code"
      maxLength={128} value={value.otp} onChange={e=>onChange({...value,otp:e.target.value})}/></label>
    <small>Use um código ainda não utilizado. A confirmação vale por até dois minutos e apenas uma operação bem-sucedida.</small>
  </fieldset>;
}

export async function confirmIdentity(credentials: Credentials) {
  const response = await fetch(endpoint+'/reauth', {
    method:'POST', headers:{'Content-Type':'application/json'}, signal:AbortSignal.timeout(15000),
    body:JSON.stringify({password:credentials.password, ...(credentials.otp ? {otp:credentials.otp.trim()} : {})}),
  });
  if (!response.ok) {
    const data = await response.json().catch(()=>null);
    const detail=data?.detail;
    throw new Error(typeof detail==='string' ? detail : 'Não foi possível confirmar sua identidade.');
  }
}

const fmt=(value:string)=>new Date(value).toLocaleString('pt-BR');
const roles: Record<string,string> = {admin:'Administrador',operator:'Operador',viewer:'Somente leitura'};
const actions: Record<string,string> = {
  login:'Entrada', logout:'Saída', security_reauth:'Confirmação de identidade', security_revoke_session:'Revogação de sessão',
  account_create:'Criação de conta', account_role:'Alteração de perfil', account_password:'Troca de senha',
  account_enable:'Ativação de conta', account_disable:'Desativação de conta',
};
const outcomes:Record<string,string> = {'200':'Sucesso','201':'Criado','204':'Concluído','401':'Credenciais/sessão inválidas','403':'Acesso recusado','429':'Limite de tentativas'};
export function SecurityCenter() {
  const [data,setData]=useState<Overview|null>(null);
  const [after,setAfter]=useState<string|null>(null);
  const [reload,setReload]=useState(0);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [target,setTarget]=useState<Session|null>(null);
  const [credentials,setCredentials]=useState(emptyCredentials);
  const [busy,setBusy]=useState(false);

  useEffect(()=>{
    const controller = new AbortController();
    setData(null);setError('');
    fetch(endpoint+(after?'?after='+encodeURIComponent(after):''),{signal:controller.signal})
      .then(async r=>{if(!r.ok)throw new Error();return r.json() as Promise<Overview>;})
      .then(d=>{if(!controller.signal.aborted)setData(d);})
      .catch(()=>{if(!controller.signal.aborted)setError('Não foi possível consultar a central.');});
    return ()=>controller.abort();
  },[after,reload]);

  async function revoke() {
    if(!target||!credentials.password||busy)return;
    setBusy(true);setError('');setNotice('');
    try {
      const pending=confirmIdentity(credentials);
      setCredentials(emptyCredentials());
      await pending;
      const r=await fetch(endpoint+'/sessions/'+encodeURIComponent(target.id),{
        method:'DELETE',signal:AbortSignal.timeout(10000),
      });
      if(!r.ok)throw new Error('Não foi possível confirmar a revogação. Atualize a lista antes de tentar novamente.');
      setTarget(null);setNotice('Sessão revogada. O usuário deverá entrar novamente.');
      setAfter(null);setReload(n=>n+1);
    }catch(e){setError(e instanceof Error?e.message:'Revogação indisponível.');}
    finally{setCredentials(emptyCredentials());setBusy(false);}
  }
  return <main className="ops-card security-center inv-stack">
    <h1><ShieldCheck size={25}/> Central de segurança</h1>
    <p>Gerencie o acesso ao Maps NOC sem expor senhas, tokens ou códigos de sessão.</p>
    {notice&&<p role="status" className="inv-success">{notice}</p>}
    {error&&<p role="alert" className="inv-error">{error}</p>}
    <MfaEnrollment/>
    <section className="inv-stack" aria-label="Sessões ativas">
      <div className="inv-record-title"><h2>Sessões ativas</h2>
        <button className="inv-secondary" onClick={()=>setReload(n=>n+1)} disabled={busy}><RefreshCw size={15}/> Atualizar</button></div>
      {!data&&!error&&<p role="status">Consultando sessões…</p>}
      {data?.sessions.length===0&&<p>Nenhuma sessão nesta página.</p>}
      {data?.sessions.map(s=><article className="inv-record" key={s.id}>
        <div className="inv-record-title"><strong>{s.username} · {roles[s.role]??s.role}</strong>{s.current?'Sessão atual':
          <button className="inv-danger-ghost" disabled={busy} onClick={()=>{setCredentials(emptyCredentials());setTarget(s);setError('');}}><UserRoundX size={15}/> Revogar</button>}</div>
        <small>Início: {fmt(s.created_at)} · Expira: {fmt(s.expires_at)}</small>
      </article>)}
      {target&&<section className="inv-record inv-stack" aria-label="Confirmar revogação">
        <strong>Encerrar sessão de {target.username}?</strong>
        <ReauthFields value={credentials} onChange={setCredentials} disabled={busy}/>
        <div className="inv-tabs"><button disabled={busy} onClick={()=>{setTarget(null);setCredentials(emptyCredentials());}}>Cancelar</button>
          <button disabled={!credentials.password||busy} onClick={()=>void revoke()}>Confirmar revogação</button></div>
      </section>}
      <div className="inv-tabs"><button disabled={!after||busy} onClick={()=>setAfter(null)}>Primeira página</button>
        <button disabled={!data?.next||busy} onClick={()=>setAfter(data?.next??null)}>Próxima página</button></div>
    </section>
    <section className="inv-stack" aria-label="Atividade de segurança">
      <h2>Atividade de segurança recente</h2>
      <p>Últimos 50 eventos de autenticação, administração e recusas. O histórico completo permanece na Auditoria.</p>
      {data?.events.map(e=><article key={e.id} className="inv-record">
        <strong>{actions[e.action]??e.action} · {outcomes[e.outcome]??e.outcome}</strong>
        <small>{fmt(e.happened_at)} · {e.username??'Sistema ou tentativa anônima'}</small>
      </article>)}
    </section>
  </main>;
}
