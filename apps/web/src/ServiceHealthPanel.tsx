import { useEffect, useRef, useState } from 'react';
import { sampleTime } from './monitoring';

type Health = {
  api: 'running';
  database: { status: 'ready' | 'migration_required' | 'unavailable'; schema_version: number | null; required_version: number };
  zabbix_cache: { status: 'fresh' | 'stale' | 'unavailable'; last_success: number | null; mode?: 'live' | 'demo' | null };
};

const databaseLabel = { ready: 'disponível', migration_required: 'migração pendente', unavailable: 'não disponível' };
const cacheLabel = { fresh: 'recente', stale: 'desatualizado', unavailable: 'sem leitura válida' };
const expiresAfter = 60_000;

export function ServiceHealthPanel() {
  const [result, setResult] = useState<Health | null>(null);
  const [checked, setChecked] = useState<number | null>(null);
  const [expired, setExpired] = useState(false);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState('');
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  useEffect(() => {
    if (checked === null) return;
    const timer = window.setTimeout(() => setExpired(true), expiresAfter);
    return () => window.clearTimeout(timer);
  }, [checked]);

  async function check() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    setResult(null);
    setChecked(null);
    setExpired(false);
    setLoading(true);
    setNote('');
    try {
      const response = await fetch('/api/v1/noc/service-health', {
        signal: controller.signal, credentials: 'same-origin', cache: 'no-store',
      });
      if (!response.ok && response.status !== 503) throw new Error();
      const payload: Health = await response.json();
      if (payload.api !== 'running' || !Object.hasOwn(databaseLabel, payload.database?.status) ||
          !Object.hasOwn(cacheLabel, payload.zabbix_cache?.status) || !Number.isInteger(payload.database.required_version))
        throw new Error();
      if (active.current !== controller) return;
      setResult(payload);
      setChecked(Date.now());
    } catch {
      if (active.current === controller) setNote(
        'Não foi possível consultar a saúde. Verifique a API, a conexão e sua sessão.'
      );
    } finally {
      window.clearTimeout(timeout);
      if (active.current === controller) {
        active.current = null;
        setLoading(false);
      }
    }
  }

  return <section className="inv-stack" aria-label="Saúde do Maps NOC">
    <h3>Saúde do Maps NOC</h3>
    <p className="inv-muted">Checagem local, sem consultar os equipamentos. O resultado vale por um minuto.</p>
    <button type="button" className="inv-secondary" disabled={loading} onClick={() => void check()}>
      {loading ? 'Verificando…' : checked === null ? 'Verificar saúde' : 'Verificar novamente'}
    </button>
    <div aria-live="polite">
      {note && <p className="inv-error">{note}</p>}
      {expired && <p className="inv-muted">Verificação vencida. Consulte novamente.</p>}
      {result && checked !== null && !expired && <div className="inv-record inv-stack">
        <p><strong>API:</strong> respondeu</p>
        <p><strong>Banco:</strong> {databaseLabel[result.database.status]}</p>
        <p><strong>Esquema:</strong> {result.database.schema_version ?? 'sem leitura'} · exigido {result.database.required_version}</p>
        <p><strong>Cache Zabbix:</strong> {cacheLabel[result.zabbix_cache.status]}
          {result.zabbix_cache.mode === 'demo' ? ' (demonstração)' : ''}
          {result.zabbix_cache.last_success ? ` · última coleta ${sampleTime(result.zabbix_cache.last_success)}` : ''}</p>
        <p className="inv-muted">Verificado às {sampleTime(checked / 1000)}</p>
      </div>}
    </div>
  </section>;
}
