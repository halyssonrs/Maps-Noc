import { BookOpen, Plus, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { constructionNames, inventoryTitles, requestInventory, type AssetKind, type Inventory } from './inventory';

const equipmentKinds = ['olt', 'cto', 'splitter', 'ont', 'splice', 'odf'] as const;

function portNumber(count: number, label: (index: number) => string, kind: 'pon' | 'optical', direction: 'in' | 'out') {
  return Array.from({ length: count }, (_, index) => ({ label: label(index), kind, direction }));
}

export function InventoryCatalog({ data, onSaved }: { data: Inventory; onSaved: () => Promise<void> }) {
  const [category, setCategory] = useState<'equipment' | 'cable'>('equipment');
  const [form, setForm] = useState(false);
  const [kind, setKind] = useState<AssetKind>('olt');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? '').trim();
    const model = { name: text('name'), vendor: text('vendor') || null, model: text('model') || null };
    setSaving(true);
    setFeedback(null);
    try {
      if (category === 'equipment') {
        const inputs = Number(fields.get('inputs'));
        const outputs = Number(fields.get('outputs'));
        const prefix = text('prefix') || '0/1/';
        const ports = kind === 'olt'
          ? portNumber(outputs, (index) => `${prefix}${index}`, 'pon', 'out')
          : [
            ...portNumber(kind === 'ont' ? 1 : inputs, (index) => kind === 'ont' ? 'GPON' : `IN-${index + 1}`, 'optical', 'in'),
            ...portNumber(kind === 'ont' ? 0 : outputs, (index) => `OUT-${index + 1}`, 'optical', 'out'),
          ];
        await requestInventory('/equipment-templates', { method: 'POST', body: JSON.stringify({
          ...model, kind, cto_capacity: kind === 'cto' ? Number(fields.get('capacity')) : null, ports,
        }) });
      } else {
        await requestInventory('/cable-templates', { method: 'POST', body: JSON.stringify({
          ...model, construction: fields.get('construction'), strand_count: Number(fields.get('strands')),
          fibers_per_tube: text('fibersPerTube') ? Number(fields.get('fibersPerTube')) : null,
        }) });
      }
      await onSaved();
      setForm(false);
      setFeedback({ error: false, text: 'Modelo cadastrado.' });
    } catch (error) {
      setFeedback({ error: true, text: error instanceof Error ? error.message : 'Erro ao salvar o modelo.' });
    } finally {
      setSaving(false);
    }
  }

  return <section className="inv-stack" aria-label="Catálogo de modelos">
    <div className="inv-form">
      <label>Tipo de catálogo<select value={category} onChange={(event) => {
        setCategory(event.target.value as typeof category); setForm(false); setFeedback(null);
      }}><option value="equipment">Equipamentos</option><option value="cable">Cabos ópticos</option></select></label>
      {!form && <button className="inv-primary" type="button" onClick={() => { setFeedback(null); setForm(true); }}><Plus size={16} /> Novo modelo</button>}
    </div>
    {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'inv-error' : 'inv-success'}>{feedback.text}</p>}
    {form && <form className="inv-form" onSubmit={save}>
      <div className="inv-section-title"><h3>{category === 'equipment' ? 'Modelo de equipamento' : 'Modelo de cabo'}</h3>
        <button className="plain-button" type="button" aria-label="Cancelar modelo" onClick={() => setForm(false)}><X size={16} /></button>
      </div>
      <label>Nome no catálogo<input name="name" required maxLength={180} /></label>
      <div className="inv-grid"><label>Fabricante<input name="vendor" maxLength={180} /></label>
        <label>Modelo de fábrica<input name="model" maxLength={180} /></label></div>
      {category === 'equipment' ? <>
        <label>Categoria do equipamento<select value={kind} onChange={(event) => setKind(event.target.value as AssetKind)}>
          {equipmentKinds.map((value) => <option key={value} value={value}>{inventoryTitles[value]}</option>)}
        </select></label>
        {kind === 'olt' && <label>Prefixo PON<input name="prefix" defaultValue="0/1/" maxLength={70} /></label>}
        <div className="inv-grid" key={kind}>
          {kind !== 'olt' && kind !== 'ont' && <label>Entradas ópticas<input name="inputs" type="number" min={0} max={128} defaultValue={1} required /></label>}
          {kind !== 'ont' && <label>{kind === 'olt' ? 'Portas PON' : 'Saídas ópticas'}
            <input name="outputs" type="number" min={kind === 'olt' ? 1 : 0} max={kind === 'olt' ? 256 : 128} defaultValue={kind === 'olt' || kind === 'cto' || kind === 'splitter' ? 8 : 1} required />
          </label>}
          {kind === 'cto' && <label>Capacidade CTO<input name="capacity" type="number" min={1} max={256} defaultValue={8} required /></label>}
        </div>
        {kind === 'ont' && <p className="inv-muted">O modelo cria uma entrada óptica GPON.</p>}
      </> : <>
        <label>Construção<select name="construction">
          {Object.entries(constructionNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <div className="inv-grid"><label>Quantidade de fibras<input name="strands" type="number" min={1} max={864} defaultValue={12} required /></label>
          <label>Fibras por tubo<input name="fibersPerTube" type="number" min={1} max={24} placeholder="Opcional" /></label></div>
      </>}
      <button className="inv-primary" type="submit" disabled={saving}>Salvar modelo</button>
    </form>}
    <h3 className="inv-section-title"><BookOpen size={16} /> Modelos disponíveis</h3>
    {category === 'equipment' ? data.equipment_templates.map((item) => <article className="inv-record" key={item.id}>
      <div className="inv-record-title"><strong>{item.name}</strong></div>
      <p>{inventoryTitles[item.kind]} · {item.ports.length} {item.ports.length === 1 ? 'porta' : 'portas'}</p>
      {(item.vendor || item.model) && <small>{[item.vendor, item.model].filter(Boolean).join(' · ')}</small>}
    </article>) : data.cable_templates.map((item) => <article className="inv-record" key={item.id}>
      <div className="inv-record-title"><strong>{item.name}</strong></div>
      <p>{constructionNames[item.construction]} · {item.strand_count} FO{item.fibers_per_tube ? ` · ${item.fibers_per_tube} FO por tubo` : ''}</p>
      {(item.vendor || item.model) && <small>{[item.vendor, item.model].filter(Boolean).join(' · ')}</small>}
    </article>)}
  </section>;
}
