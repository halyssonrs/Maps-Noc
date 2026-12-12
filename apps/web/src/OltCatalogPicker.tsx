import { useState } from 'react';
import { EquipmentPhoto, catalogEquipmentVisual } from './EquipmentPhoto';
import { matchesModel, type EquipmentTemplate } from './inventory';

export function OltCatalogPicker({ templates, templateId, onChoose }: {
  templates: EquipmentTemplate[]; templateId: string; onChoose: (id: string, vendor?: string) => void;
}) {
  const [brand, setBrand] = useState('');
  const [query, setQuery] = useState('');
  const olts = templates.filter(t => t.kind === 'olt');
  const selected = olts.find(t => String(t.id) === templateId);
  const vendors = [...new Set(olts.flatMap(t => t.vendor?.trim() ? [t.vendor.trim()] : []))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const models = olts.filter(t => String(t.id) === templateId ||
    ((!brand || t.vendor?.trim() === brand) && matchesModel(t, query)));
  return <>
    <label>Marca da OLT<select value={brand} onChange={e => {
      const next = e.target.value;
      setBrand(next); setQuery(''); onChoose('', next);
    }}>
      <option value="">Todas as marcas / cadastro manual</option>
      {vendors.map(vendor => <option key={vendor} value={vendor}>{vendor}</option>)}
    </select></label>
    <label>Buscar modelo<input value={query} onChange={e => setQuery(e.target.value)} placeholder="Ex.: MA5800-X7" /></label>
    <label>Modelo do catálogo<select value={templateId} onChange={e => onChoose(e.target.value, brand)}>
      <option value="">Cadastro manual / outro modelo</option>
      {models.map(t => <option key={t.id} value={t.id}>{t.vendor} · {t.model ?? t.name}{t.rack_height_u ? ' · ' + t.rack_height_u + 'U' : ' · altura não informada'}</option>)}
    </select></label>
    {selected && <EquipmentPhoto template={catalogEquipmentVisual(selected)} className="olt-picker-photo" alt={selected.name} />}
    {selected && <p className="inv-muted">{selected.rack_height_u
      ? 'Altura do chassi: ' + selected.rack_height_u + 'U.'
      : 'Altura não cadastrada; informe a altura real para montar no rack.'}
      {' '}As placas e as portas instaladas devem corresponder à unidade real.</p>}
  </>;
}
