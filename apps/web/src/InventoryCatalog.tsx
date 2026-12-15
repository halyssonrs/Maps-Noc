import { EquipmentPhoto, catalogEquipmentVisual, OltPhotoReference, NetworkPhotoReference, AuxiliaryPhotoReference } from './EquipmentPhoto';
import { findOltPanel } from './oltPanelCatalog';
import { findAuxiliaryPanel } from './auxiliaryPanelCatalog';
import { findNetworkPanel } from './networkPanelCatalog';
import { BookOpen, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { CatalogTypeCodes } from './CatalogTypeCodes';
import { CableInterior } from './CableInterior';
import { colorStandards } from './cableLayout';
import { ArchiveDialog, Modal, type DeletionTarget } from './deletionUi';
import { constructionNames, inventoryTitles, matchesModel, requestInventory, type AssetKind, type CableTemplate, type EquipmentTemplate, type Inventory } from './inventory';

const equipmentKinds = ['olt', 'cto', 'splitter', 'ont', 'splice', 'odf', 'dio', 'optical_module', 'rack', 'router', 'switch', 'server', 'patch_cord', 'equipment'] as const;
const ethernetKinds: AssetKind[] = ['olt', 'router', 'switch', 'server', 'patch_cord', 'equipment', 'ont', 'dio', 'odf'];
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

interface PortDraft { label: string; kind: 'pon' | 'optical' | 'ethernet'; direction: 'in' | 'out' }

interface EquipmentDraft {
  code: string; name: string; vendor: string; model: string;
  capacity: string; slotCount: string; rackHeight: string; ctoCapacity: string; ports: PortDraft[];
}

function equipmentDraft(item: EquipmentTemplate): EquipmentDraft {
  return {
    code: item.code ?? '', name: item.name, vendor: item.vendor ?? '', model: item.model ?? '',
    rackHeight: item.rack_height_u?.toString() ?? '',
    capacity: item.kind === 'rack' ? '' : item.capacity?.toString() ?? '',
    slotCount: item.kind === 'rack' ? (item.slot_count?.toString() ?? item.capacity?.toString() ?? '') : '',
    ctoCapacity: item.kind === 'cto' ? (item.cto_capacity?.toString() ?? '') : '',
    ports: item.ports.map(port => ({ label: port.label, kind: port.kind, direction: port.direction ?? 'out' })),
  };
}

function EquipmentTemplateEditor({ item, onSaved, onClose }: {
  item: EquipmentTemplate; onSaved: () => Promise<void>; onClose: () => void;
}) {
  const [draft, setDraft] = useState<EquipmentDraft>(() => equipmentDraft(item));
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  function updatePort(index: number, change: Partial<PortDraft>) {
    setDraft(current => ({ ...current, ports: current.ports.map((port, i) => i === index ? { ...port, ...change } : port) }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = draft.name.trim();
    const vendor = draft.vendor.trim();
    const model = draft.model.trim();
    if (!name || (!item.splitter_catalog && (!vendor || !model))) { setMessage('Informe nome, fabricante e modelo.'); return; }
    if (draft.ports.some(port => !port.label.trim())) { setMessage('Todas as portas precisam de rótulo.'); return; }
    const labels = draft.ports.map(port => port.label.trim().toLocaleLowerCase('pt-BR'));
    if (new Set(labels).size !== labels.length) { setMessage('Use rótulos de porta únicos.'); return; }
    if (item.kind === 'rack' && !Number(draft.slotCount)) { setMessage('Informe o número de posições do rack.'); return; }
    if (item.kind === 'cto' && !Number(draft.ctoCapacity)) { setMessage('Informe a capacidade de saídas da CTO.'); return; }
    const ports = draft.ports.map(port => ({ label: port.label.trim(), kind: port.kind, direction: port.direction }));
    const slotCount = item.kind === 'rack' ? Number(draft.slotCount) : null;
    const ctoCapacity = item.kind === 'cto' ? Number(draft.ctoCapacity) : null;
    const capacity = item.kind === 'rack' ? slotCount : item.kind === 'cto' ? null : draft.capacity ? Number(draft.capacity) : null;
    setBusy(true); setMessage('');
    try {
      const file = fields.get('replacementPhoto');
      const replacement = file instanceof File && file.size ? await imageData(file) : null;
      await requestInventory(`/equipment-templates/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          code: draft.code || null, name, kind: item.kind, vendor: vendor || null, model: model || null,
          cto_capacity: ctoCapacity, capacity, slot_count: slotCount, ports,
          rack_height_u: draft.rackHeight ? Number(draft.rackHeight) : null,
          ...(replacement ? { image_data: replacement } : {}),
        }),
      });
      await onSaved();
      onClose();
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : 'Não foi possível salvar o modelo.');
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={`Editar ${item.name}`} onClose={onClose} wide>
    <form className="modal-form" onSubmit={save}>
    <div className="modal-body">
      <div className="inv-grid">
        <label>Código do modelo<input value={draft.code} maxLength={80} onChange={event => setDraft({ ...draft, code: event.target.value })} /></label>
        <label>Nome no catálogo<input value={draft.name} maxLength={180} onChange={event => setDraft({ ...draft, name: event.target.value })} required /></label>
      </div>
      <div className="inv-grid">
        <label>Fabricante<input value={draft.vendor} maxLength={180} onChange={event => setDraft({ ...draft, vendor: event.target.value })} required={!item.splitter_catalog} /></label>
        <label>Modelo de fábrica<input value={draft.model} maxLength={180} onChange={event => setDraft({ ...draft, model: event.target.value })} required={!item.splitter_catalog} /></label>
      </div>
      <div className="inv-grid">
        {item.kind === 'rack' && <label>Nº de posições (U)<input value={draft.slotCount} type="number" min={1} max={60} onChange={event => setDraft({ ...draft, slotCount: event.target.value })} required /></label>}
        {['olt','switch','router'].includes(item.kind) && <label>Altura no rack (U)<input value={draft.rackHeight} type="number" min={1} max={60}
          onChange={event => setDraft({ ...draft, rackHeight: event.target.value })} /></label>}
        {item.kind === 'cto' && <label>Capacidade de saídas<input value={draft.ctoCapacity} type="number" min={1} max={256} onChange={event => setDraft({ ...draft, ctoCapacity: event.target.value })} required /></label>}
        {item.kind !== 'rack' && item.kind !== 'cto' && <label>Capacidade nominal<input value={draft.capacity} type="number" min={1} max={256} onChange={event => setDraft({ ...draft, capacity: event.target.value })} /></label>}
      </div>
      <label>Foto frontal do modelo (própria ou autorizada)<input name="replacementPhoto" type="file" accept="image/png,image/jpeg,image/webp" />
        <small>A foto cadastrada substitui a ilustração; deixe vazio para conservar a imagem atual. Máximo 512 KiB.</small></label>
      <div className="modal-section-title">Portas do modelo</div>
      {item.splitter_catalog && <p className="inv-muted">As portas deste perfil do catálogo são fixas.</p>}
      <fieldset disabled={Boolean(item.splitter_catalog)}>
      <div className="template-ports">
        {draft.ports.map((port, index) => <div className="template-port" key={`${port.label}-${index}`}>
          <input value={port.label} maxLength={80} aria-label={`Rótulo da porta ${index + 1}`}
            onChange={event => updatePort(index, { label: event.target.value })} />
          <select value={port.kind} aria-label={`Tipo da porta ${index + 1}`}
            onChange={event => updatePort(index, { kind: event.target.value as PortDraft['kind'] })}>
            <option value="pon">PON</option><option value="optical">Óptica</option><option value="ethernet">Ethernet</option>
          </select>
          <select value={port.direction} aria-label={`Direção da porta ${index + 1}`}
            onChange={event => updatePort(index, { direction: event.target.value as 'in' | 'out' })}>
            <option value="in">Entrada</option><option value="out">Saída</option>
          </select>
          <button type="button" className="plain-button" aria-label={`Remover porta ${index + 1}`} onClick={() => setDraft({ ...draft, ports: draft.ports.filter((_, i) => i !== index) })}><X size={14} /></button>
        </div>)}
      </div>
      <button type="button" className="inv-secondary" onClick={() => setDraft({ ...draft, ports: [...draft.ports, { label: `PORT-${draft.ports.length + 1}`, kind: 'ethernet', direction: 'out' }] })}>
        <Plus size={14} /> Adicionar porta
      </button>
      </fieldset>
      {message && <p className="inv-error" role="alert">{message}</p>}
    </div>
      <footer className="modal-actions">
        <button type="button" className="inv-secondary" onClick={onClose}>Cancelar</button>
        <button type="submit" className="inv-primary" disabled={busy}>Salvar modelo</button>
      </footer>
    </form>
  </Modal>;
}

function CableTemplateEditor({ item, onSaved, onClose }: {
  item: CableTemplate; onSaved: () => Promise<void>; onClose: () => void;
}) {
  const [message, setMessage] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? '').trim();
    try {
      const payload = {
        code: text('code') || null, name: text('name'), vendor: text('vendor'), model: text('model'),
        construction: text('construction'), strand_count: Number(text('strands')),
        fibers_per_tube: text('fibersPerTube') ? Number(text('fibersPerTube')) : null,
        tube_count: text('tubes') ? Number(text('tubes')) : null,
        ...readCableSpecification(form),
      };
      await requestInventory(`/cable-templates/${item.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      await onSaved();
      onClose();
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : 'Não foi possível salvar o modelo de cabo.');
    }
  }
  return <Modal title={`Editar ${item.name}`} onClose={onClose} wide>
    <form className="modal-form" onSubmit={save}>
    <div className="modal-body">
      <div className="inv-grid">
        <label>Código do modelo<input name="code" defaultValue={item.code ?? ''} maxLength={80} /></label>
        <label>Nome no catálogo<input name="name" defaultValue={item.name} maxLength={180} required /></label>
      </div>
      <div className="inv-grid">
        <label>Fabricante<input name="vendor" defaultValue={item.vendor ?? ''} maxLength={180} /></label>
        <label>Modelo de fábrica<input name="model" defaultValue={item.model ?? ''} maxLength={180} /></label>
      </div>
      <div className="inv-grid">
        <label>Construção<select name="construction" defaultValue={item.construction}>
          {Object.entries(constructionNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Quantidade de fibras<input name="strands" type="number" min={1} max={144} defaultValue={item.strand_count} required /></label>
        <label>Fibras por tubo<input name="fibersPerTube" type="number" min={1} max={144} defaultValue={item.fibers_per_tube ?? ''} /></label>
        <label>Quantidade de tubos<input name="tubes" type="number" min={1} max={144} defaultValue={item.tube_count ?? ''} /></label>
      </div>
      <CableSpecificationFields item={item} />
      {message && <p className="inv-error" role="alert">{message}</p>}
    </div>
      <footer className="modal-actions">
        <button type="button" className="inv-secondary" onClick={onClose}>Cancelar</button>
        <button type="submit" className="inv-primary">Salvar modelo</button>
      </footer>
    </form>
  </Modal>;
}

function TemplateEditor({ kind, item, onSaved, onClose }: {
  kind: 'equipment' | 'cable'; item: EquipmentTemplate | CableTemplate;
  onSaved: () => Promise<void>; onClose: () => void;
}) {
  return kind === 'equipment'
    ? <EquipmentTemplateEditor item={item as EquipmentTemplate} onSaved={onSaved} onClose={onClose} />
    : <CableTemplateEditor item={item as CableTemplate} onSaved={onSaved} onClose={onClose} />;
}

export function InventoryCatalog({ data, onSaved }: { data: Inventory; onSaved: () => Promise<void> }) {
  const [category, setCategory] = useState<'equipment' | 'cable' | 'type'>('equipment');
  const [query, setQuery] = useState('');
  const [form, setForm] = useState(false);
  const [kind, setKind] = useState<AssetKind>('olt');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState<{ kind: 'equipment' | 'cable'; item: EquipmentTemplate | CableTemplate } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<DeletionTarget | null>(null);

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
          ...model, kind, rack_height_u: ['olt','switch','router'].includes(kind) && text('rackHeight') ? Number(text('rackHeight')) : null, cto_capacity: kind === 'cto' ? Number(fields.get('capacity')) : null, slot_count: slotCount,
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
      }}><option value="equipment">Equipamentos</option><option value="cable">Cabos ópticos</option><option value="type">Códigos por tipo</option></select></label>
      {category !== 'type' && !form && <button className="inv-primary" type="button" onClick={() => { setFeedback(null); setForm(true); }}><Plus size={16} /> Novo modelo</button>}
    </div>
    {category === 'cable' && <p className="inv-muted">Os perfis FTTx são genéricos. Confira a ficha do cabo instalado antes de informar tubos, cores, tipo de fibra ou atenuação.</p>}
    {category === 'type' ? <CatalogTypeCodes data={data} onSaved={onSaved} /> : <>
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
        {['olt','switch','router'].includes(kind) && <label>Altura no rack (U)<input name="rackHeight" type="number" min={1} max={60} /></label>}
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
      <p>{inventoryTitles[item.kind]}{item.rack_height_u ? ` · ${item.rack_height_u}U` : ''} · {item.ports.length} {item.ports.length === 1 ? 'porta' : 'portas'}</p>
      {item.splitter_catalog && <small>Perfil genérico · {item.splitter_catalog.shares.length ? 'Desbalanceado' : 'Balanceado'}
        {item.splitter_catalog.inputs > 1 && ' · Sem divisão automática no diagrama'}</small>}
      <EquipmentPhoto template={catalogEquipmentVisual(item)} className="catalog-photo" alt={item.name} />
      {findOltPanel(item) && <small>{item.has_image ? 'Foto cadastrada · ' : 'Ilustração de referência · '}
        <OltPhotoReference panel={findOltPanel(item)!} /></small>}
      {findNetworkPanel(item) && <small>{item.has_image ? 'Foto cadastrada · ' : 'Imagem frontal de referência · '}
        <NetworkPhotoReference panel={findNetworkPanel(item)!} /></small>}
      {findAuxiliaryPanel(item) && <small>{item.has_image ? 'Foto cadastrada · ' : 'Ilustração de referência · '}
        <AuxiliaryPhotoReference panel={findAuxiliaryPanel(item)!} /></small>}
      {item.dimensions_mm && Object.keys(item.dimensions_mm).length > 0 && <p>
        {[item.dimensions_mm.width, item.dimensions_mm.height, item.dimensions_mm.depth].map(value => value ?? '—').join(' × ')} mm
      </p>}
      {(item.vendor || item.model) && <small>{[item.vendor, item.model].filter(Boolean).join(' · ')}</small>}
      <div className="catalog-actions">
        <button type="button" className="inv-secondary" onClick={() => setEditing({ kind: 'equipment', item })}><Pencil size={13} /> Editar</button>
        <button type="button" className="inv-danger-ghost" onClick={() => setArchiveTarget({ entity: 'equipment-templates', id: item.id, code: item.code ?? '', name: item.name })}>
          <Trash2 size={13} /> Excluir
        </button>
      </div>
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
      <div className="catalog-actions">
        <button type="button" className="inv-secondary" onClick={() => setEditing({ kind: 'cable', item })}><Pencil size={13} /> Editar</button>
        <button type="button" className="inv-danger-ghost" onClick={() => setArchiveTarget({ entity: 'cable-templates', id: item.id, code: item.code ?? '', name: item.name })}>
          <Trash2 size={13} /> Excluir
        </button>
      </div>
    </article>)}
    {editing && <TemplateEditor kind={editing.kind} item={editing.item} onSaved={onSaved} onClose={() => setEditing(null)} />}
    {archiveTarget && <ArchiveDialog target={archiveTarget} onClose={() => setArchiveTarget(null)} onArchived={() => void onSaved()} />}
    </>}
  </section>;
}
