import { useState, type FormEvent } from 'react';
import type { FeatureCollection } from 'geojson';
import { InventoryPages } from './InventoryPages';
import { requestInventory, type Asset, type PendingCto } from './inventory';

interface Props {
  entries: PendingCto[];
  poles: Asset[];
  onMap: (collection: FeatureCollection) => void;
  onSaved: () => Promise<void>;
}

interface SupportPreview {
  token: string; ready: number; generated_poles: number; review: number;
  rows: { id: number; code: string; status: 'ready' | 'review'; pole_code?: string; reason?: string }[];
}

export function PendingCtos({ entries, poles, onMap, onSaved }: Props) {
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const [poleCode, setPoleCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [supportPreview, setSupportPreview] = useState<SupportPreview | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const perPage = 15;
  const total = Math.max(1, Math.ceil(entries.length / perPage));
  const current = Math.min(page, total - 1);

  function locate(rows: PendingCto[]) {
    onMap({ type: 'FeatureCollection', features: rows.map(row => ({
      type: 'Feature', geometry: row.geometry, properties: { name: row.code, preview_status: 'pending' },
    })) });
  }

  async function resolve(event: FormEvent<HTMLFormElement>, row: PendingCto) {
    event.preventDefault();
    if (busy) return;
    const pole = poles.find(asset => asset.code === poleCode.trim());
    if (!pole) {
      setMessage({ error: true, text: 'Informe o código exato de um poste já cadastrado.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await requestInventory(`/geogrid/pending-ctos/${row.id}/resolve`, {
        method: 'POST', body: JSON.stringify({ pole_id: pole.id }),
      });
      await onSaved();
      setEditing(null);
      setMessage({ error: false, text: `CTO ${row.code} vinculada ao poste ${pole.code}.` });
    } catch (failure) {
      setMessage({ error: true, text: failure instanceof Error ? failure.message : 'Não foi possível vincular a CTO.' });
    } finally {
      setBusy(false);
    }
  }

  async function autoSupports(commit: boolean) {
    if (busy || (commit && !supportPreview)) return;
    setBusy(true); setMessage(null);
    try {
      if (!commit) {
        setSupportPreview(await requestInventory<SupportPreview>('/geogrid/pending-ctos/auto-support/preview', { method: 'POST' }));
      } else {
        const result = await requestInventory<SupportPreview>('/geogrid/pending-ctos/auto-support/confirm', {
          method: 'POST', body: JSON.stringify({ token: supportPreview!.token }),
        });
        setSupportPreview(null);
        await onSaved();
        setMessage({ error: false, text: `${result.ready} CTO(s) vinculadas · ${result.generated_poles} poste(s) gerados · ${result.review} para revisão.` });
      }
    } catch (failure) {
      setSupportPreview(null);
      setMessage({ error: true, text: failure instanceof Error ? failure.message : 'Não foi possível preparar os postes.' });
    } finally { setBusy(false); }
  }

  if (!entries.length && !message) return null;
  return <section className="inv-stack" aria-label="CTOs pendentes de poste">
    <h3 className="inv-section-title">CTOs pendentes de poste <span className="inv-count">{entries.length}</span></h3>
    <p className="inv-muted">São pontos no mapa, fora da topologia. Confirme o poste físico para incluir a CTO no inventário operacional.</p>
    {message && <p role={message.error ? 'alert' : 'status'} className={message.error ? 'inv-error' : 'inv-success'}>{message.text}</p>}
    {entries.length > 0 && <button type="button" className="inv-secondary" onClick={() => locate(entries)}>Ver pendentes no mapa</button>}
    {entries.length > 0 && !supportPreview && <button type="button" className="inv-secondary" disabled={busy}
      onClick={() => void autoSupports(false)}>Preparar postes automáticos das CTOs pendentes</button>}
    {supportPreview && <div className="inv-record inv-stack" aria-label="Prévia de postes das pendências">
      <strong>{supportPreview.ready} CTO(s) aptas · {supportPreview.generated_poles} novos postes · {supportPreview.review} para revisão</strong>
      <small>Os suportes serão inferidos da coordenada da CTO; confirme em campo. Vincular impede desfazer os lotes originais.</small>
      {supportPreview.rows.slice(0, 12).map(row => <small key={row.id}>{row.code} · {row.pole_code ?? row.reason}</small>)}
      {supportPreview.rows.length > 12 && <small>Mais {supportPreview.rows.length - 12} registros na prévia.</small>}
      <div className="inv-actions">
        <button type="button" className="inv-secondary" disabled={busy} onClick={() => setSupportPreview(null)}>Cancelar</button>
        <button type="button" className="inv-primary" disabled={busy || !supportPreview.ready} onClick={() => void autoSupports(true)}>
          Confirmar postes automáticos</button>
      </div>
    </div>}
    {entries.slice(current * perPage, (current + 1) * perPage).map(row => <article className="inv-record" key={row.id}>
      <strong>{row.code}</strong>
      {row.name !== row.code && <p>{row.name}</p>}
      <div className="inv-actions">
        <button type="button" className="inv-secondary" onClick={() => locate([row])}>Localizar</button>
        <button type="button" className="inv-secondary" disabled={busy} onClick={() => {
          setEditing(row.id); setPoleCode(''); setMessage(null);
        }}>Vincular poste</button>
      </div>
      {editing === row.id && <form className="inv-form" onSubmit={event => void resolve(event, row)}>
        <label>Código do poste real<input required maxLength={80} value={poleCode} list="geogrid-pending-poles"
          onChange={event => setPoleCode(event.target.value)} /></label>
        <datalist id="geogrid-pending-poles">{poles.filter(pole => pole.code.toLowerCase().includes(poleCode.trim().toLowerCase()))
          .slice(0, 40).map(pole => <option key={pole.id} value={pole.code}>{pole.name}</option>)}</datalist>
        <div className="inv-actions">
          <button type="button" className="inv-secondary" disabled={busy} onClick={() => {
            setEditing(null); setMessage(null);
          }}>Cancelar</button>
          <button type="submit" className="inv-primary" disabled={busy}>Confirmar vínculo</button>
        </div>
      </form>}
    </article>)}
    <InventoryPages page={current} total={total} onPage={setPage} />
  </section>;
}
