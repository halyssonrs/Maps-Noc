import { useEffect, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Cable, ExternalLink, GitBranch, MapPin, PanelsTopLeft, Server, X } from 'lucide-react';
import type { FeatureCollection } from 'geojson';
import { createNetworkIndex, targetKey, type NetworkTarget } from './networkInspectorModel';
import { type Asset, type CableRecord, type Inventory } from './inventory';
import { RackCabinet } from './RackCabinet';
import { createEquipmentPhotoLookup } from './EquipmentPhoto';
import type { PortLeds } from './PortLed';
import { OpticalSchematic } from './CtoSchematic';
import { spliceDiagram } from './spliceDiagram';
import { cableFiberLayout, fiberLabel, fiberStatus, fiberStatuses } from './cableLayout';
import { safeSplitTarget, splitAsset, splitGeometry, splitRackLayout, splitViewFor, type SplitView } from './splitWorkspaceModel';
import './splitWorkspace.css';

const limit = (value: number) => Math.round(Math.max(25, Math.min(46, value)));
const views = [{ id: 'topology', label: 'Topologia', Icon: GitBranch }, { id: 'rack', label: 'Rack', Icon: Server },
  { id: 'optical', label: 'Diagrama óptico', Icon: Cable }] as const;
const noReadings: PortLeds = { states: new Map(), connected: new Set(), mode: null };
const noDraft = { actions: [], positions: {} };

type Props = {
  inventory: Inventory | null; target: NetworkTarget | null;
  onTarget: (target: NetworkTarget) => void;
  onLocate: (geometry: FeatureCollection) => void;
  onOpen: (target: NetworkTarget, view: SplitView) => void;
  onClose: () => void;
};

export function SplitWorkspace({ inventory, target, onTarget, onLocate, onOpen, onClose }: Props) {
  const index = useMemo(() => inventory && createNetworkIndex(inventory), [inventory]);
  const safe = index && target && safeSplitTarget(index, target) ? target : null;
  const key = safe ? targetKey(safe) : '';
  const [manualView, setManualView] = useState<{ key: string; view: SplitView }>();
  const [width, setWidth] = useState(34);
  const view = manualView?.key === key ? manualView.view : index ? splitViewFor(index, safe) : 'topology';
  const selected = index && safe ? index.item(safe) : null;
  const geometry = index && safe ? splitGeometry(index, safe) : null;
  const asset = index ? splitAsset(index, safe) : undefined;
  const site = safe?.kind === 'site' ? index?.sites.get(safe.id) : asset?.site_id != null ? index?.sites.get(asset.site_id) : undefined;
  const rack = asset?.kind === 'rack' ? asset : asset ? index?.assetRack(asset.id) : undefined;
  const cable = safe?.kind === 'cable' ? index?.cables.get(safe.id) : undefined;
  const box = asset?.kind === 'cto' || asset?.kind === 'splice' ? asset : undefined;
  const links = index && safe ? index.related(safe).filter(row => safeSplitTarget(index, row.target)) : [];
  const parents = index && safe ? index.parents(safe).filter(row => safeSplitTarget(index, row)) : [];
  const rackChoices = site ? links.filter(row => row.group === 'Racks') : [];
  const opticChoices = links.filter(row => {
    const next = index && splitAsset(index, row.target);
    return row.target.kind === 'cable' || next?.kind === 'cto' || next?.kind === 'splice';
  });
  const locate = (next: NetworkTarget) => {
    if (!index || !safeSplitTarget(index, next)) return;
    const nextGeometry = splitGeometry(index, next);
    onTarget(next);
    if (nextGeometry) onLocate(nextGeometry.data);
  };
  function resize(event: PointerEvent<HTMLDivElement>) {
    const frame = event.currentTarget.closest('.workspace')?.getBoundingClientRect();
    if (frame && frame.width > 0) setWidth(limit(100 * (frame.right - event.clientX) / frame.width));
  }
  function onResizeKey(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setWidth(value => event.key === 'Home' ? 25 : event.key === 'End' ? 46 :
      limit(value + (event.key === 'ArrowLeft' ? 2 : -2)));
  }

  const targetButtons = (items: typeof links, label: string) => <ul className="split-target-list" aria-label={label}>
    {items.slice(0, 80).map(({ target: next, group }) => {
      const item = index?.item(next);
      return item && <li key={targetKey(next)}><button type="button" onClick={() => locate(next)}>
        <span>{item.label}</span><small>{group} · {item.type}</small>
      </button></li>;
    })}
  </ul>;

  return <>
    <div className="split-workspace-resizer" role="separator" tabIndex={0} aria-label="Largura da tela dividida"
      aria-orientation="vertical" aria-controls="split-workspace-panel" aria-valuemin={25} aria-valuemax={46} aria-valuenow={width}
      onKeyDown={onResizeKey} onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
      }} onPointerMove={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event);
      }} onPointerUp={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      }} />
    <aside className="split-workspace" id="split-workspace-panel" aria-label="Tela dividida" style={{ flexBasis: `${width}%` }}>
      <header className="split-workspace-header">
        <PanelsTopLeft size={18} aria-hidden="true" />
        <div><small>MAPA E INFRAESTRUTURA</small><h2>Tela dividida</h2></div>
        <button type="button" className="inv-secondary" onClick={onClose} aria-label="Fechar tela dividida"><X size={17} /></button>
      </header>
      <div className="split-workspace-content">
        {selected && safe ? <>
          <div className="split-workspace-selection">
            {parents.length > 0 && <nav aria-label="Caminho do elemento selecionado">
              {parents.map(parent => <button type="button" key={targetKey(parent)} onClick={() => locate(parent)}>{index?.item(parent)?.label}</button>)}
            </nav>}
            <small>{selected.type}</small><h3>{selected.label}</h3>
            {selected.detail !== selected.label && <p>{selected.detail}</p>}
            {geometry && <button type="button" className="inv-secondary" onClick={() => onLocate(geometry.data)}>
              <MapPin size={15} /> {geometry.label}
            </button>}
          </div>
          <div className="split-workspace-views" role="group" aria-label="Vista de infraestrutura">
            {views.map(({ id, Icon, label }) => <button type="button" className={view === id ? 'inv-primary' : 'inv-secondary'}
              key={id} aria-pressed={view === id} onClick={() => setManualView({ key, view: id })}><Icon size={15} /> {label}</button>)}
          </div>
          {view === 'topology' && <>
            <p className="split-workspace-hint">Relações registradas deste elemento. Uma montagem ou ponta de cabo não comprova continuidade óptica.</p>
            {links.length ? targetButtons(links, 'Vínculos registrados') : <p className="split-workspace-hint">Nenhum vínculo cadastrado para este elemento.</p>}
            {links.length > 80 && <p className="split-workspace-hint">A prévia lista os primeiros 80 vínculos.</p>}
            <button className="inv-secondary split-open-view" type="button" onClick={() => onOpen(safe, view)}>
              <ExternalLink size={15} /> Abrir topologia completa
            </button>
          </>}
          {view === 'rack' && inventory && (rack ? <>
            <RackPreview key={rack.id} data={inventory} rack={rack} onSelect={id => locate({ kind: 'asset', id })} />
            <button className="inv-secondary split-open-view" type="button" onClick={() => onOpen({ kind: 'asset', id: rack.id }, view)}>
              <ExternalLink size={15} /> Abrir rack completo
            </button>
          </> : rackChoices.length ? targetButtons(rackChoices, 'Racks do POP') : <p className="split-workspace-hint">Nenhum rack vinculado a este elemento.</p>)}
          {view === 'optical' && inventory && (cable || box ? <>
            {cable ? <CablePreview key={cable.id} data={inventory} cable={cable} ends={targetButtons(
              links.filter(row => row.group.startsWith('Extremidade')), 'Pontas cadastradas')}/> :
              box && <BoxPreview key={box.id} data={inventory} box={box} />}
            <button className="inv-secondary split-open-view" type="button"
              onClick={() => onOpen(cable ? { kind: 'cable', id: cable.id } : { kind: 'asset', id: box!.id }, view)}>
              <ExternalLink size={15} /> Abrir diagrama completo
            </button>
          </> : opticChoices.length ? targetButtons(opticChoices, 'Elementos ópticos vinculados') :
            <p className="split-workspace-hint">Nenhuma caixa ou cabo vinculado para pré-visualizar.</p>)}
        </> : <div className="split-workspace-empty">
          <MapPin size={25} aria-hidden="true" />
          <h3>Selecione um ponto no mapa</h3>
          <p>Abra a prévia de um POP, equipamento, CTO ou cabo sem tirar o mapa da tela. Também é possível usar a busca.</p>
          {!inventory && <p role="status">Inventário ainda indisponível.</p>}
        </div>}
      </div>
    </aside>
  </>;
}

function RackPreview({ data, rack, onSelect }: { data: Inventory; rack: Asset; onSelect: (id: number) => void }) {
  const [face, setFace] = useState<'front' | 'rear'>('front');
  const [cords, setCords] = useState(true);
  const layout = useMemo(() => splitRackLayout(data, rack), [data, rack]);
  const photoFor = useMemo(() => createEquipmentPhotoLookup(data.equipment_templates), [data.equipment_templates]);
  const visible = layout.mounted.filter(row => row.face === face || row.full_depth);
  const unavailable = layout.unplaced.concat(layout.mounted.filter(row => row.face == null && !row.full_depth));
  return <section className="split-rack" aria-label="Prévia da elevação do rack">
    <h4>{rack.code} · Elevação registrada</h4>
    <div className="split-workspace-views" role="group" aria-label="Face do rack">
      <button type="button" className={face === 'front' ? 'inv-primary' : 'inv-secondary'} aria-pressed={face === 'front'} onClick={() => setFace('front')}>Frente</button>
      <button type="button" className={face === 'rear' ? 'inv-primary' : 'inv-secondary'} aria-pressed={face === 'rear'} onClick={() => setFace('rear')}>Traseira</button>
      <label><input type="checkbox" checked={cords} onChange={event => setCords(event.currentTarget.checked)} /> Mostrar cordões</label>
    </div>
    {layout.units.length > 0 ? <RackCabinet data={data} rack={rack} leds={noReadings} placements={visible} units={layout.units}
      start={layout.start} descending={layout.descending} face={face} angled={false} turn={0} closed={false}
      showCords={cords} photoFor={photoFor} onSelect={onSelect} /> :
      <p className="split-workspace-hint">Altura em U não cadastrada. A prévia não presume dimensões.</p>}
    {unavailable.length > 0 && <details className="split-rack-unplaced"><summary>Sem posição ou face conhecida ({unavailable.length})</summary>
      {unavailable.map(row => <button type="button" className="inv-secondary" key={row.asset_id} onClick={() => onSelect(row.asset_id)}>{row.asset.code}</button>)}
    </details>}
    <p className="split-workspace-hint">Vista somente leitura. Ligações registradas, sem afirmar estado das portas.</p>
  </section>;
}

function BoxPreview({ data, box }: { data: Inventory; box: Asset }) {
  const diagram = useMemo(() => spliceDiagram(data, box, noDraft), [data, box]);
  return <OpticalSchematic subject={box} diagram={diagram} heading={box.kind === 'cto' ? 'Terminal de atendimento · CTO' : 'Caixa de emenda'}
    metadata={[]} />;
}

function CablePreview({ data, cable, ends }: { data: Inventory; cable: CableRecord; ends: React.ReactNode }) {
  const [fiberId, setFiberId] = useState<number | null>(null);
  const groups = useMemo(() => [...cableFiberLayout(cable, data.cable_templates.find(row => row.id === cable.template_id),
    data.fibers.filter(row => row.cable_id === cable.id).sort((a, b) => a.strand - b.strand))], [data.cable_templates, data.fibers, cable]);
  const occupied = useMemo(() => new Set(data.links.map(row => row.fiber_id)), [data.links]);
  const fibers = groups.flatMap(([, group]) => group.fibers);
  const active = fibers.find(row => row.id === fiberId);
  useEffect(() => { if (fiberId != null && !active) setFiberId(null); }, [active, fiberId]);
  return <section className="split-optical" aria-label="Prévia das fibras registradas">
    <h4>{fibers.length} fibras cadastradas · {cable.code}</h4>
    {ends}
    <p className="split-workspace-hint">A disposição ilustra o cadastro do cabo, não mede perda nem comprova sinal.</p>
    {groups.length ? groups.map(([tube, group]) => <details key={tube} open={groups.length === 1}>
      <summary>{tube ? `Tubo ${tube}` : 'Fibras'} · {group.fibers.length} FO</summary>
      <div className="split-fiber-grid">{group.fibers.map(fiber => <button type="button" key={fiber.id} title={fiberLabel(fiber)}
        aria-label={fiberLabel(fiber)} aria-pressed={fiberId === fiber.id} onClick={() => setFiberId(fiber.id)}>
        <span className="split-fiber-swatch" style={{ background: fiber.color }} /> {fiber.strand}
      </button>)}</div>
    </details>) : <p className="split-workspace-hint">Não há fibras cadastradas neste cabo.</p>}
    {active && <output>{fiberLabel(active)} · {fiberStatuses[fiberStatus(active, occupied)]}</output>}
  </section>;
}
