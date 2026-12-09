import { useState, type FormEvent } from 'react';
import { catalogTypeTitles, requestInventory, type CatalogKind, type Inventory } from './inventory';

export function CatalogTypeCodes({ data, onSaved }: { data: Inventory; onSaved: () => Promise<void> }) {
  const [kind, setKind] = useState<CatalogKind>('pole');
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const currentCode = data.catalog_type_codes?.find((entry) => entry.kind === kind)?.code ?? '';

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    setPending(true);
    setFeedback(null);
    try {
      await requestInventory(`/catalog/type-codes/${kind}`, { method: 'PUT', body: JSON.stringify({ code: value || null }) });
      await onSaved();
      setFeedback({ error: false, text: value ? 'Código padrão salvo.' : 'Código padrão removido.' });
    } catch (error) {
      setFeedback({ error: true, text: error instanceof Error ? error.message : 'Não foi possível salvar o código.' });
    } finally {
      setPending(false);
    }
  }

  return <div className="inv-stack">
    <form className="inv-form" onSubmit={save}>
      <h3>Códigos padrão por tipo</h3>
      <p className="inv-muted">Valem em todos os POPs, inclusive para itens já cadastrados. Um modelo com código próprio tem prioridade.</p>
      <label>Tipo de item<select value={kind} disabled={pending} onChange={(event) => {
        setKind(event.target.value as CatalogKind);
        setFeedback(null);
      }}>
        {Object.entries(catalogTypeTitles).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Código padrão<input key={`${kind}:${currentCode}`} defaultValue={currentCode} name="code" maxLength={80}
        pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" placeholder="Ex.: 01" disabled={pending} />
        <small>Os zeros à esquerda são mantidos. Para remover o padrão, deixe o campo em branco e salve.</small>
      </label>
      <button className="inv-primary" type="submit" disabled={pending}>Salvar código padrão</button>
      {feedback && <p className={feedback.error ? 'inv-error' : 'inv-success'} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    </form>
    {Boolean(data.catalog_type_codes?.length) && <ul className="technical-rows" aria-label="Códigos configurados">
      {data.catalog_type_codes?.map((entry) => <li key={entry.kind}>
        <span>{catalogTypeTitles[entry.kind]}</span><strong>{entry.code}</strong>
        <button type="button" className="plain-button" disabled={pending} onClick={() => {
          setKind(entry.kind);
          setFeedback(null);
        }}>Editar</button>
      </li>)}
    </ul>}
  </div>;
}
