import { BookOpen, Plus, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { CableInterior } from './CableInterior';
import { colorStandards } from './cableLayout';
import { constructionNames, inventoryTitles, matchesModel, requestInventory, type AssetKind, type CableTemplate, type Inventory } from './inventory';

const equipmentKinds = ['olt', 'cto', 'splitter', 'ont', 'splice', 'odf', 'dio', 'optical_module', 'rack', 'router', 'switch', 'server', 'patch_cord'] as const;
const ethernetKinds: AssetKind[] = ['olt', 'router', 'switch', 'server', 'patch_cord'];
const opticalKinds: AssetKind[] = ['cto', 'splitter', 'splice', 'odf', 'dio', 'optical_module', 'patch_cord'];

function imageData(file: File) {
  if (!file.size) return Promise.resolve(null);
  if (file.size > 512 * 1024) return Promise.reject(new Error('A imagem deve ter até 512 KiB.'));
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    reader.readAsDataURL(file);
  });
}

function portNumber(count: number, label: (index: number) => string, kind: 'pon' | 'optical' | 'ethernet', direction: 'in' | 'out') {
  return Array.from({ length: count }, (_, index) => ({ label: label(index), kind, direction }));
}

function readCableSpecification(form: FormData) {
  const text = (key: string) => String(form.get(key) ?? '');
  const colors = (key: string) => text(key).trim().split(/[\s,]+/).filter(Boolean);
  const marks = (key: string) => {
    const sequence = text(key);
    return sequence.trim() ? sequence.split(/\r?\n/).map(line => line.trim()) : [];
  };
  const attenuation: Record<string, number> = {};
  for (const line of text('attenuation').split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
    const match = line.match(/^(\d{3,4})\s*[:=]\s*(\d+(?:[.,]\d+)?)$/);
    if (!match || String(Number(match[1])) in attenuation) throw new Error('Informe um valor por comprimento de onda, por exemplo 1310 = 0,35.');
    attenuation[String(Number(match[1]))] = Number(match[2].replace(',', '.'));
  }
  return { color_standard: text('standard'), fiber_type: text('fiberType') || null, attenuation_db_km: attenuation,
    fiber_colors: colors('fiberColors'), tube_colors: colors('tubeColors'), fiber_marks: marks('fiberMarks'), tube_marks: marks('tubeMarks') };
}

function CableSpecificationFields({ item }: { item?: CableTemplate }) {
  return <>
    <label>Tipo de fibra<select name="fiberType" defaultValue={item?.fiber_type ?? ''}>
      <option value="">Não informado</option>{['G.652D', 'G.657A1', 'G.657A2'].map(type => <option key={type}>{type}</option>)}
    </select></label>
    <label>Atenuação por comprimento de onda (dB/km)<textarea name="attenuation" rows={3} maxLength={1000}
      defaultValue={Object.entries(item?.attenuation_db_km ?? {}).map(([nm, value]) => `${nm} = ${value}`).join('\n')}
      placeholder={'1310 = 0,35\n1550 = 0,22'} /></label>
    <label>Padrão de identificação<select name="standard" defaultValue={item ? item.color_standard ?? 'legacy' : 'abnt'}>
      {Object.entries(colorStandards).filter(([key]) => item || key !== 'legacy').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <details open={item ? true : undefined}><summary>Cores e marcações do fabricante</summary>
      <div className="inv-form">
        <label>Cores das fibras no catálogo<textarea name="fiberColors" rows={2} maxLength={7000} defaultValue={item?.fiber_colors?.join(' ')} placeholder="#1D5BFF #FFC83A" /></label>
        <label>Cores dos tubos no catálogo<textarea name="tubeColors" rows={2} maxLength={7000} defaultValue={item?.tube_colors?.join(' ')} placeholder="#3469A8 #CC4624" /></label>
        <label>Marcações das fibras<textarea name="fiberMarks" rows={2} maxLength={12000} defaultValue={item?.fiber_marks?.join('\n')} /></label>
        <label>Marcações dos tubos<textarea name="tubeMarks" rows={2} maxLength={12000} defaultValue={item?.tube_marks?.join('\n')} /></label>
        <small>Informe cores hexadecimais em sequência. Use uma linha por marcação, com texto como “2 anéis” ou uma cor hexadecimal para representar uma faixa. Deixe uma linha vazia nas posições sem marcação.</small>
      </div>
    </details>
  </>;
}

function CablePalette({ item, onSaved }: { item: CableTemplate; onSaved: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      await requestInventory(`/cable-templates/${item.id}/specification`, {
        method: 'PATCH', body: JSON.stringify(readCableSpecification(form)),
      });
      await onSaved();
      setMessage('Especificação atualizada.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Falha ao salvar a especificação.');
    } finally {
      setBusy(false);
    }
  }
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Editar especificação e cores</summary>
    {open && <form className="inv-form" onSubmit={save}>
      <CableSpecificationFields item={item} />
      <button className="inv-secondary" disabled={busy}>Salvar especificação</button>
      {message && <p role="status">{message}</p>}
    </form>}
  </details>;
}

function CableModelInterior({ item }: { item: CableTemplate }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Visualizar interior do modelo</summary>
    {open && <CableInterior template={item} fibers={Array.from({ length: item.strand_count }, (_, index) => ({
      id: index + 1, cable_id: 0, strand: index + 1,
    }))} />}
  </details>;
}

export function InventoryCatalog({ data, onSaved }: { data: Inventory; onSaved: () => Promise<void> }) {
  const [category, setCategory] = useState<'equipment' | 'cable'>('equipment');
  const [query, setQuery] = useState('');
  const [form, setForm] = useState(false);
  const [kind, setKind] = useState<AssetKind>('olt');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? '').trim();

    setSaving(true);
    setFeedback(null);
    try {
      const file = fields.get('image');
      const dimensions = Object.fromEntries(['width', 'height', 'depth']
        .filter(key => text(key)).map(key => [key, Number(text(key))]));
      const model = { code: text('code') || null, name: text('name'), vendor: text('vendor'), model: text('model'),
        dimensions_mm: Object.keys(dimensions).length ? dimensions : null,
        image_data: file instanceof File ? await imageData(file) : null };
      if (category === 'equipment') {
        const inputs = Number(fields.get('inputs'));
        const outputs = Number(fields.get('outputs'));
        const prefix = text('prefix') || '0/1/';
        const customPorts = text('customPorts');
        const ports = customPorts ? customPorts.split(/\r?\n/).filter(line => line.trim()).map(line => {
          const parts = line.split('|').map(part => part.trim());
          if (parts.length !== 3 || !parts[0]) throw new Error('Informe cada porta no formato Rótulo | tipo | direção.');
          const [label, kind, direction] = parts;
          return { label, kind, direction };
        }) : [
          ...portNumber(kind === 'olt' ? outputs : 0, index => `${prefix}${index}`, 'pon', 'out'),
          ...portNumber(kind === 'ont' ? 1 : inputs, index => kind === 'ont' ? 'GPON' : `IN-${index + 1}`, 'optical', 'in'),
          ...portNumber(opticalKinds.includes(kind) ? outputs : 0, index => `OUT-${index + 1}`, 'optical', 'out'),
          ...portNumber(Number(fields.get('ethernet')), index => `ETH-${index + 1}`, 'ethernet', 'out'),
        ];
        const slotCount = text('slots') ? Number(text('slots')) : null;
        await requestInventory('/equipment-templates', { method: 'POST', body: JSON.stringify({
          ...model, kind, cto_capacity: kind === 'cto' ? Number(fields.get('capacity')) : null, slot_count: slotCount,
          capacity: kind === 'rack' ? slotCount : text('deviceCapacity') ? Number(text('deviceCapacity')) : null, ports,
        }) });
      } else {
        await requestInventory('/cable-templates', { method: 'POST', body: JSON.stringify({
          ...model, construction: fields.get('construction'), strand_count: Number(fields.get('strands')),
          fibers_per_tube: text('fibersPerTube') ? Number(fields.get('fibersPerTube')) : null,
          tube_count: text('tubes') ? Number(fields.get('tubes')) : null,
          ...readCableSpecification(fields),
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
      <label>Código do modelo<input name="code" maxLength={80} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" placeholder="Automático se vazio" /></label>
      <label>Imagem do modelo<input name="image" type="file" accept="image/png,image/jpeg,image/webp" /></label>
      <div className="inv-grid">
        {Object.entries({ width: 'Largura', height: 'Altura', depth: 'Profundidade' }).map(([key, label]) =>
          <label key={key}>{label} (mm)<input name={key} type="number" min="0.01" max="100000" step="any" /></label>)}
      </div>
      <label>Nome no catálogo<input name="name" required maxLength={180} /></label>
      <div className="inv-grid"><label>Fabricante<input name="vendor" required maxLength={180} /></label>
        <label>Modelo de fábrica<input name="model" required maxLength={180} /></label></div>
      {category === 'equipment' ? <>
        <label>Categoria do equipamento<select value={kind} onChange={(event) => setKind(event.target.value as AssetKind)}>
          {equipmentKinds.map((value) => <option key={value} value={value}>{inventoryTitles[value]}</option>)}
        </select></label>
        {kind === 'olt' && <label>Prefixo PON<input name="prefix" defaultValue="0/1/" maxLength={70} /></label>}
        <div className="inv-grid" key={kind}>
          {opticalKinds.includes(kind) && <label>Entradas ópticas<input name="inputs" type="number" min={0} max={128} defaultValue={1} required /></label>}
          {(kind === 'olt' || opticalKinds.includes(kind)) && <label>{kind === 'olt' ? 'Portas PON' : 'Saídas ópticas'}
            <input name="outputs" type="number" min={kind === 'olt' ? 1 : 0} max={kind === 'olt' ? 256 : 128} defaultValue={kind === 'olt' || kind === 'cto' || kind === 'splitter' ? 8 : 1} required />
          </label>}
          {kind === 'cto' && <label>Capacidade CTO<input name="capacity" type="number" min={1} max={256} defaultValue={8} required /></label>}
        </div>
        <div className="inv-grid">
          <label>Slots do equipamento<input name="slots" type="number" min={1} max={60} required={kind === 'rack'} /></label>
          {kind !== 'rack' && <label>Capacidade nominal<input name="deviceCapacity" type="number" min={1} max={256}
            required={['dio', 'server', 'patch_cord', 'optical_module'].includes(kind)} /></label>}
          {ethernetKinds.includes(kind) && <label>Portas Ethernet<input name="ethernet" type="number" min={0} max={256} defaultValue={0} /></label>}
        </div>
        {kind !== 'rack' && <label>Portas com rótulos próprios<textarea name="customPorts" rows={3} maxLength={26000}
          placeholder="GPON 0/1/0 | pon | out" /><small>Uma linha por porta. Use pon, optical ou ethernet e in ou out. A lista substitui as portas geradas.</small></label>}
        {kind === 'ont' && <p className="inv-muted">O modelo cria uma entrada óptica GPON.</p>}
      </> : <>
        <label>Construção<select name="construction">
          {Object.entries(constructionNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <div className="inv-grid"><label>Quantidade de fibras<input name="strands" type="number" min={1} max={144} defaultValue={12} required /></label>
          <label>Quantidade de tubos<input name="tubes" type="number" min={1} max={144} /></label>
          <label>Fibras por tubo<input name="fibersPerTube" type="number" min={1} max={144} /></label></div>
        <small className="inv-muted">O último tubo pode ficar incompleto. Para cabos sem tubos, deixe os dois campos vazios.</small>
        <CableSpecificationFields />
      </>}
      <button className="inv-primary" type="submit" disabled={saving}>Salvar modelo</button>
    </form>}
    <label className="inv-form">Pesquisar código, fabricante ou modelo
      <input value={query} onChange={event => setQuery(event.target.value)} />
    </label>
    <h3 className="inv-section-title"><BookOpen size={16} /> Modelos disponíveis</h3>
    {category === 'equipment' ? data.equipment_templates.filter(item => matchesModel(item, query)).map((item) => <article className="inv-record" key={item.id}>
      <div className="inv-record-title"><strong>{item.code ? `${item.code} · ` : ''}{item.name}</strong></div>
      <p>{inventoryTitles[item.kind]} · {item.ports.length} {item.ports.length === 1 ? 'porta' : 'portas'}</p>
      {item.has_image && <img className="catalog-photo" alt={item.name} loading="lazy" src={`/api/v1/inventory/catalog/${category}/${item.id}/image`} />}
      {item.dimensions_mm && Object.keys(item.dimensions_mm).length > 0 && <p>
        {[item.dimensions_mm.width, item.dimensions_mm.height, item.dimensions_mm.depth].map(value => value ?? '—').join(' × ')} mm
      </p>}
      {(item.vendor || item.model) && <small>{[item.vendor, item.model].filter(Boolean).join(' · ')}</small>}
    </article>) : data.cable_templates.filter(item => matchesModel(item, query)).map((item) => <article className="inv-record" key={item.id}>
      <div className="inv-record-title"><strong>{item.code ? `${item.code} · ` : ''}{item.name}</strong></div>
      <p>{constructionNames[item.construction]} · {item.strand_count} FO{item.fibers_per_tube ? ` · ${item.fibers_per_tube} FO por tubo` : ''}</p>
      {item.has_image && <img className="catalog-photo" alt={item.name} loading="lazy" src={`/api/v1/inventory/catalog/${category}/${item.id}/image`} />}
      {item.dimensions_mm && Object.keys(item.dimensions_mm).length > 0 && <p>
        {[item.dimensions_mm.width, item.dimensions_mm.height, item.dimensions_mm.depth].map(value => value ?? '—').join(' × ')} mm
      </p>}
      {(item.vendor || item.model) && <small>{[item.vendor, item.model].filter(Boolean).join(' · ')}</small>}
      <p>{[colorStandards[item.color_standard ?? 'legacy'], item.fiber_type, item.tube_count ? `${item.tube_count} tubos` : null].filter(Boolean).join(' · ')}</p>
      <CableModelInterior item={item} />
      <CablePalette item={item} onSaved={onSaved} />
    </article>)}
  </section>;
}
