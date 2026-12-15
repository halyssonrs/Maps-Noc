import { OltCatalogPicker } from './OltCatalogPicker';
import { NetworkPanelPicker } from './NetworkPanelPicker';
import { AutomaticPortFields, readPortPlan } from './AutomaticPortFields';
import type { NetworkPanelProfile } from './networkPanelCatalog';
import { hardwareColor, hardwareStyleLabel, hardwareStyles, isHardwareKind, type MarkerStyle } from './hardwareMapSymbols';
import { isOpticalMarkerKind, markerColors, markerHousingColor, type MarkerColor } from './assetMapSymbols';
import { Crosshair, Route, Save, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { cableMapColor } from './cableMapColors';
import type { Coordinate } from './data';
import { formatDistance, routeLength } from './geography';
import {
  constructionNames, hasAutomaticCode, inventoryTable, inventoryTitles, matchesModel, portLabel, requestInventory, resolveCatalogCode, type Asset, type CableRecord,
  type Inventory, type InventoryKind, type LocationRecord, type Port,
} from './inventory';

export type EditableRecord = LocationRecord | Asset | CableRecord | Port;
export type MapPick =
  | { kind: 'point'; inventoryKind?: InventoryKind; receive: (point: Coordinate, mountId?: number) => void }
  | { kind: 'terminal'; end: CableEnd; receive: (assetId: number) => void }
  | { kind: 'line'; points: Coordinate[]; receive: (points: Coordinate[]) => void;
      editing?: boolean; selected?: number; action?: 'select' | 'insert' | 'move'; previous?: Coordinate[][] };

const cableEnds = ['origin', 'destination'] as const;
type CableEnd = typeof cableEnds[number];
const endLabel: Record<CableEnd, string> = { origin: 'Origem do cabo', destination: 'Destino do cabo' };
const endValue = (cable: CableRecord | undefined, end: CableEnd) => cable?.[`${end}_site_id`] ? `site:${cable[`${end}_site_id`]}`
  : cable?.[`${end}_asset_id`] ? `asset:${cable[`${end}_asset_id`]}` : '';
export type PickLocation = (request: MapPick) => void;

function coordinates(line: Coordinate[]) {
  return line.map(([lng, lat]) => `${lng}, ${lat}`).join('\n');
}

function parseLine(value: string): Coordinate[] {
  return value.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const fields = line.split(',').map((part) => part.trim());
    if (fields.length !== 2 || fields.some((part) => !part || !Number.isFinite(Number(part)))) {
      throw new Error('Use uma linha por vértice, no formato longitude, latitude, com ponto decimal.');
    }
    return [Number(fields[0]), Number(fields[1])];
  });
}

interface Props {
  data: Inventory;
  kind: InventoryKind;
  record?: EditableRecord;
  mapGeometry?: { point?: Coordinate; line?: Coordinate[]; mountId?: number; focusReserve?: boolean; cableMode?: 'edit' | 'ends' };
  projectId?: number;
  onPick: PickLocation;
  onCancel: () => void;
  onSaved: (generatedCode?: string) => Promise<void>;
}

export function InventoryForm({ data, kind, record, mapGeometry, projectId, onPick, onCancel, onSaved }: Props) {
  const geometry = record && 'geometry' in record ? record.geometry : undefined;
  const initialPoint = geometry?.type === 'Point' ? geometry.coordinates : mapGeometry?.point;
  const isPort = kind === 'pon' || kind === 'optical';
  const isCable = kind === 'cable';
  const automaticCode = hasAutomaticCode(kind);
  const cable = record && 'route_m' in record ? record : undefined;
  const endsOnly = Boolean(cable && mapGeometry?.cableMode === 'ends');
  const [ends, setEnds] = useState(() => ({ origin: endValue(cable, 'origin'), destination: endValue(cable, 'destination') }));
  const equipmentMarker = record && 'marker_color' in record ? record.marker_color ?? null : null;
  const [markerColor, setMarkerColor] = useState<MarkerColor | null>(() => equipmentMarker);
  const equipmentStyle = record && 'marker_style' in record ? record.marker_style ?? null : null;
  const [markerStyle, setMarkerStyle] = useState<MarkerStyle | null>(() => equipmentStyle);
  const markerStyles = hardwareStyles(kind);
  const markerPreviewColor = isOpticalMarkerKind(kind) ? markerHousingColor(kind, markerColor)
    : isHardwareKind(kind) ? hardwareColor(kind, markerColor) : undefined;
  const isAsset = inventoryTable(kind) === 'assets';
  const [longitude, setLongitude] = useState(initialPoint?.[0].toString() ?? '');
  const [latitude, setLatitude] = useState(initialPoint?.[1].toString() ?? '');
  const [line, setLine] = useState(geometry?.type === 'LineString' ? coordinates(geometry.coordinates) : coordinates(mapGeometry?.line ?? []));
  const [poles, setPoles] = useState<number[]>([]);
  const [ontPort, setOntPort] = useState('');
  const [modelQuery, setModelQuery] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [oltVendor, setOltVendor] = useState('');
  const [networkReference, setNetworkReference] = useState<NetworkPanelProfile>();
  const [manualIdentity,setManualIdentity]=useState<{vendor?:string;model?:string}>({});
  const [equipmentCapacity,setEquipmentCapacity]=useState('');
  const [ctoCapacityDraft,setCtoCapacityDraft]=useState(record && 'cto_capacity' in record ? String(record.cto_capacity??'') : '');
  const [manualRackHeight, setManualRackHeight] = useState(record && 'rack_height_u' in record ? String(record.rack_height_u ?? '') : '');
  const [strandCount, setStrandCount] = useState('12');
  const [mapColor, setMapColor] = useState<string | null>(() => cable?.map_color ?? null);
  const [measured, setMeasured] = useState(cable?.measured_m?.toString() ?? '');
  const [reserve, setReserve] = useState(record && 'reserve_m' in record ? String(record.reserve_m) : '0');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const table = inventoryTable(kind);
  const equipmentTemplates = isAsset ? data.equipment_templates.filter((template) => template.kind === kind) : [];
  const equipmentTemplate = equipmentTemplates.find((template) => template.id === Number(templateId));
  const isImportedMount = Boolean(record && data.rack_placements?.some(p => p.asset_id === record.id));
  const actualRackHeight = equipmentTemplate?.rack_height_u?.toString() ?? manualRackHeight;
  const cableTemplate = isCable ? data.cable_templates.find(template => template.id === (cable?.template_id ?? Number(templateId))) : undefined;
  const defaultColor = cableMapColor(cable
    ? data.fibers.filter(fiber => fiber.cable_id === cable.id).length
    : cableTemplate?.strand_count ?? Number(strandCount));
  const catalogCode = record
    ? record.catalog_code
    : resolveCatalogCode(data, kind, equipmentTemplate?.code ?? cableTemplate?.code);
  const terminals = data.assets.filter(asset => ['dio', 'splice', 'cto', 'odf', 'olt', 'ont', 'splitter', 'pole'].includes(asset.kind));
  const terminalOptions = <>
    <option value="">Sem terminação</option>
    <optgroup label="CTOs e caixas de emenda">{terminals.filter(asset => asset.kind === 'cto' || asset.kind === 'splice').map(asset =>
      <option key={asset.id} value={`asset:${asset.id}`}>{asset.code} · {asset.name}</option>)}</optgroup>
    <optgroup label="Outros equipamentos e postes">{terminals.filter(asset => asset.kind !== 'cto' && asset.kind !== 'splice').map(asset =>
      <option key={asset.id} value={`asset:${asset.id}`}>{asset.code} · {asset.name}</option>)}</optgroup>
    <optgroup label="POPs">{data.sites.map(site => <option key={site.id} value={`site:${site.id}`}>{site.code}</option>)}</optgroup>
  </>;
  const terminalFields = <fieldset className="cable-terminal-fields">
    <legend>Pontas do cabo</legend>
    <p className="inv-muted">Vincule as caixas das pontas A e Z. O vínculo não muda o traçado nem cria fusões.</p>
    <div className="inv-grid">{cableEnds.map(end => <div key={end} className="cable-terminal-field">
      <label>{endLabel[end]}<select name={end} value={ends[end]} onChange={event => setEnds({ ...ends, [end]: event.target.value })}>{terminalOptions}</select></label>
      <button type="button" className="inv-secondary" aria-label={`Escolher CTO ou caixa no mapa para ${end === 'origin' ? 'a origem' : 'o destino'}`}
        onClick={() => onPick({ kind: 'terminal', end, receive: assetId => setEnds(current => ({ ...current, [end]: `asset:${assetId}` })) })}>
        <Crosshair size={15} /> Escolher no mapa
      </button>
    </div>)}</div>
  </fieldset>;
  const showSpecs = isAsset && kind !== 'pole';
  const requiresSupport = isAsset && (kind === 'cto' || kind === 'splice');
  let drawnLength: number | null = null;
  if (isCable) {
    try { drawnLength = routeLength(parseLine(line)); } catch { /* Incomplete coordinate text is allowed during editing. */ }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFailure('');
    setPending(true);
    const values = new FormData(event.currentTarget);
    const get = (key: string) => String(values.get(key) ?? '').trim();
    const id = (key: string) => get(key) ? Number(get(key)) : null;
    const payload: Record<string, unknown> = endsOnly ? {} : { notes: get('notes') };
    try {
      if (kind === 'pop') payload.city = get('city') || null;
      if (isCable) {
        if (!endsOnly) {
          if (cable) payload.name = get('name');
          if (mapColor !== (cable?.map_color ?? null)) payload.map_color = mapColor;
          Object.assign(payload, { line: parseLine(line), reserve_m: Number(reserve),
            measured_m: get('measured') ? Number(get('measured')) : null });
          if (!cableTemplate) Object.assign(payload, {
            vendor: get('cableVendor') || null, model: get('cableModel') || null,
            construction: get('construction') || null, tube_count: id('tubes'),
          });
        }
        for (const end of cableEnds) {
          if (cable && ends[end] === endValue(cable, end)) continue;
          const [entity, key] = ends[end].split(':');
          payload[`${end}_asset_id`] = entity === 'asset' ? Number(key) : null;
          payload[`${end}_site_id`] = entity === 'site' ? Number(key) : null;
        }
        if (ends.origin && ends.origin === ends.destination) throw new Error('Origem e destino devem ser distintos.');
        if (endsOnly && Object.keys(payload).length === 0) { await onSaved(); return; }
      }
      else if (!isPort) {
        const point = [Number(longitude.replace(',', '.')), Number(latitude.replace(',', '.'))];
        if (!longitude.trim() || !latitude.trim() || !point.every(Number.isFinite) ||
            Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90) {
          throw new Error('Informe longitude entre −180 e 180 e latitude entre −90 e 90.');
        }
        payload.point = point;
      }
      if (isAsset && markerColor !== equipmentMarker) payload.marker_color = markerColor;
      if (markerStyles.length > 0 && markerStyle !== equipmentStyle) payload.marker_style = markerStyle;
      if (kind === 'cto' && !equipmentTemplate && get('capacity')) payload.cto_capacity = Number(get('capacity'));
      if (showSpecs) Object.assign(payload, {
        vendor: get('vendor') || equipmentTemplate?.vendor || null,
        model: get('model') || equipmentTemplate?.model || null, serial_number: get('serial') || null, ip_address: get('ipAddress') || null,
      });
      if (['olt','switch','router'].includes(kind) && !isImportedMount && actualRackHeight &&
          (!record || !('rack_height_u' in record) || Number(actualRackHeight) !== record.rack_height_u)) {
        payload.rack_height_u = Number(actualRackHeight);
      }
      if (!record) {
        if (isAsset || isCable || kind === 'customer') payload.project_id = id('project');
        if (isAsset && requiresSupport && !id('mount')) {
          throw new Error('CTO e caixa de emenda aérea exigem um poste de suporte cadastrado.');
        }
        if (isPort) Object.assign(payload, {
          asset_id: Number(get('asset')), label: get('code'), kind: kind === 'pon' ? 'pon' : 'optical',
          direction: kind === 'pon' ? 'out' : get('direction'),
        });
        else Object.assign(payload, { code: automaticCode && !get('code') ? undefined : get('code'), name: get('name') });
        if (isAsset) Object.assign(payload, {
          kind, site_id: id('site'), mount_id: id('mount'), template_id: equipmentTemplate?.id ?? null,
        });
        if (isCable) Object.assign(payload, {
          strand_count: cableTemplate ? null : Number(get('strands')), template_id: cableTemplate?.id ?? null, pole_ids: poles,
        });
        if (kind === 'customer' && ontPort) Object.assign(payload, { service: {
          code: get('service'), pppoe_login: get('login'), ont_port_id: Number(ontPort),
        } });
      }
      if (isAsset) {
        const plan = readPortPlan(values);
        if (plan) payload.port_plan = plan;
        if (!record && ['dio','odf','server','patch_cord','optical_module'].includes(kind) && !equipmentTemplate && equipmentCapacity) payload.capacity = Number(equipmentCapacity);
      }
      const saved = await requestInventory<{ code?: string }>(`/${table}${record ? `/${record.id}` : ''}`, {
        method: record ? 'PATCH' : 'POST', body: JSON.stringify(payload),
      });
      await onSaved(!record && automaticCode && !get('code') ? saved.code : undefined);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível salvar.');
    } finally {
      setPending(false);
    }
  }

  if (endsOnly) return <form className="inv-form" onSubmit={submit}>
    <div className="inv-section-title"><h3>Vincular pontas · {cable?.code}</h3>
      <button className="plain-button" type="button" onClick={onCancel} aria-label="Cancelar edição"><X size={17} /></button></div>
    {terminalFields}
    {failure && <p className="inv-error" role="alert">{failure}</p>}
    <button className="inv-primary" type="submit" disabled={pending}><Save size={16} /> Salvar vínculos</button>
  </form>;

  return (
    <form className="inv-form" onSubmit={submit}>
      <div className="inv-section-title">
        <h3>{record ? 'Editar' : 'Cadastrar'} {inventoryTitles[kind]}</h3>
        <button className="plain-button" type="button" onClick={onCancel} aria-label="Cancelar edição"><X size={17} /></button>
      </div>
      {record ? <p className="inv-muted">{'code' in record ? record.code : record.label}</p> : (
        <div className={isPort ? '' : 'inv-grid'}>
          <label>{isPort ? 'Rótulo da porta' : 'Código'}<input name="code" required={!automaticCode} maxLength={80} placeholder={isPort ? '0/1/0 ou IN-1' : automaticCode ? 'Gerado ao salvar se ficar vazio' : 'Identificador único da unidade'} /></label>
          {!isPort && <label>Nome<input name="name" required maxLength={180} /></label>}
        </div>
      )}
      {!record && automaticCode && <p className="inv-muted">Deixe o código em branco para gerar um identificador único, ou digite o identificador existente.</p>}
      {kind === 'pop' && <label>Cidade<input name="city" maxLength={120} defaultValue={record && 'city' in record ? record.city ?? '' : ''} /></label>}
      {!record && (isAsset || isCable || kind === 'customer') && Boolean(data.projects?.length) &&
        <label>Projeto<select name="project" defaultValue={projectId ?? ''}>
          <option value="">Sem projeto</option>
          {data.projects?.filter(project => !project.archived).map(project => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}
        </select></label>}
      {isCable && <>
        {cable && <label>Nome do cabo<input name="name" required maxLength={180} defaultValue={cable.name} /></label>}
        {terminalFields}
        {!cableTemplate && <div className="inv-grid">
          <label>Fabricante do cabo<input name="cableVendor" maxLength={180} defaultValue={cable?.vendor ?? ''} /></label>
          <label>Modelo do cabo<input name="cableModel" maxLength={180} defaultValue={cable?.model ?? ''} /></label>
          <label>Tipo de cabo<select name="construction" defaultValue={cable?.construction ?? ''}>
            <option value="">Não informado</option>{Object.entries(constructionNames).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <label>Quantidade de tubos<input name="tubes" type="number" min={1} max={864} defaultValue={cable?.tube_count ?? ''} /></label>
        </div>}
        <label>Metragem medida sem reserva (m)<input name="measured" type="number" min="0.01" max={1000000}
          step="0.01" value={measured} onChange={event => setMeasured(event.target.value)} /></label>
      </>}
      {isPort && !record && (
        <div className="inv-grid">
          <label>Equipamento<select name="asset" required defaultValue="">
            <option value="" disabled>Selecione</option>
            {data.assets.filter(({ kind: assetKind }) => kind === 'pon' ? assetKind === 'olt' :
              ['olt', 'switch', 'router', 'cto', 'splitter', 'splice', 'ont', 'odf', 'dio', 'optical_module'].includes(assetKind)).map(({ id, code }) => <option key={id} value={id}>{code}</option>)}
          </select></label>
          {kind === 'optical' && <label>Direção<select name="direction"><option value="in">Entrada</option><option value="out">Saída</option></select></label>}
        </div>
      )}
      {!record && kind === 'olt' && <OltCatalogPicker templates={equipmentTemplates} templateId={templateId}
        onChoose={(id, vendor) => { setTemplateId(id); setOltVendor(vendor ?? ''); setManualRackHeight(''); setManualIdentity({}); }} />}
      {!record && kind !== 'olt' && (equipmentTemplates.length > 0 || isCable) && <label>Buscar modelo
        <input value={modelQuery} onChange={event => setModelQuery(event.target.value)} placeholder="Código, fabricante ou modelo" />
      </label>}
      {!record && kind !== 'olt' && (equipmentTemplates.length > 0 || isCable) && <label>Modelo do catálogo
        <select value={templateId} onChange={(event) => {setTemplateId(event.target.value);setNetworkReference(undefined);setManualRackHeight('');setManualIdentity({});}}>
          <option value="">Cadastro manual</option>
          {equipmentTemplates.filter(item => String(item.id) === templateId || matchesModel(item, modelQuery)).map(({ id, code, name }) => <option key={id} value={id}>{code ? `${code} · ` : ''}{name}</option>)}
          {isCable && data.cable_templates.filter(item => String(item.id) === templateId || matchesModel(item, modelQuery)).map(({ id, code, name }) => <option key={id} value={id}>{code ? `${code} · ` : ''}{name}</option>)}
        </select>
      </label>}
      {!record && (kind==='switch'||kind==='router') && !equipmentTemplate && <NetworkPanelPicker kind={kind} selected={networkReference}
        onChoose={p=>{setNetworkReference(p);setManualRackHeight(p?.units?.toString()??'');setManualIdentity({});}} />}
      <label>Código de catálogo<input readOnly value={catalogCode ?? ''} placeholder="Não definido" />
        <small>Herdado do modelo ou tipo. Não substitui o identificador da unidade.</small>
      </label>
      {equipmentTemplate && equipmentTemplate.ports.length > 0 && <p className="inv-muted">{equipmentTemplate.ports.length} {equipmentTemplate.ports.length === 1 ? 'porta será criada' : 'portas serão criadas'} junto com o equipamento.</p>}
      {cableTemplate && <p className="inv-muted">{[`${cableTemplate.strand_count} FO`, cableTemplate.tube_count ? `${cableTemplate.tube_count} tubos` : null,
        cableTemplate.fibers_per_tube ? `até ${cableTemplate.fibers_per_tube} FO por tubo` : null, cableTemplate.fiber_type].filter(Boolean).join(' · ')}</p>}
      {!isPort && (isCable ? (
        <>
          <label>Cor do cabo no mapa
            <select value={mapColor ? 'custom' : 'auto'}
              onChange={event => setMapColor(event.target.value === 'custom' ? defaultColor : null)}>
              <option value="auto">Automática pela quantidade de fibras</option>
              <option value="custom">Personalizada</option>
            </select>
          </label>
          {mapColor ? <label>Escolher cor do cabo<input className="cable-map-color-input" type="color" value={mapColor.toLowerCase()}
            onChange={event => setMapColor(event.target.value)} /></label> :
            <p className="inv-muted cable-color-preview"><i style={{ backgroundColor: defaultColor }} />Prévia da cor automática</p>}
          <button className="inv-secondary" type="button" onClick={() => {
            try {
              const points = parseLine(line);
              onPick({ kind: 'line', points, editing: points.length >= 2, receive: (next) => setLine(coordinates(next)) });
            } catch (error) {
              setFailure(error instanceof Error ? error.message : 'Verifique as coordenadas do cabo.');
            }
          }}><Route size={16} /> {line.trim() ? 'Editar traçado no mapa' : 'Traçar cabo no mapa'}</button>
          <label>Vértices do cabo
            <textarea name="line" rows={4} required value={line} onChange={(event) => setLine(event.target.value)}
              placeholder={`-46.6100, -23.5500\n-46.6050, -23.5500`} />
          </label>
          <div className="inv-grid">
            <label>Reserva técnica (m)<input type="number" min={0} max={1_000_000} step="0.01" required value={reserve}
            autoFocus={Boolean(mapGeometry?.focusReserve)} onChange={(event) => setReserve(event.target.value)} /></label>
            {drawnLength !== null && <div className="cable-length"><span>Traçado {formatDistance(drawnLength)}</span>
              <strong>Total {formatDistance((measured ? Number(measured) : drawnLength) + Number(reserve || 0))}</strong></div>}
          </div>
        </>
      ) : (
        <>
          <div className="inv-grid">
            <label>Longitude<input name="longitude" inputMode="decimal" required value={longitude} onChange={(event) => setLongitude(event.target.value)} /></label>
            <label>Latitude<input name="latitude" inputMode="decimal" required value={latitude} onChange={(event) => setLatitude(event.target.value)} /></label>
          </div>
          <button className="inv-secondary" type="button" onClick={() => onPick({ kind: 'point', receive: ([lng, lat]) => {
            setLongitude(lng.toFixed(7)); setLatitude(lat.toFixed(7));
          } })}><Crosshair size={15} /> Selecionar coordenadas no mapa</button>
        </>
      ))}
      {isAsset && !record && <>
        <div className="inv-grid">
          <label>POP<select name="site"><option value="">Sem vínculo</option>
            {data.sites.map(({ id, code }) => <option key={id} value={id}>{code}</option>)}
          </select></label>
          {kind !== 'pole' && <label>Suporte físico<select name="mount" required={requiresSupport}
            defaultValue={mapGeometry?.mountId ? String(mapGeometry.mountId) : ''}>
            <option value="">{requiresSupport ? 'Selecione o suporte' : 'Sem vínculo'}</option>
            {data.assets.filter((asset) => asset.kind === 'pole' || (kind === 'splitter' && asset.kind === 'cto'))
              .map(({ id, code }) => <option key={id} value={id}>{code}</option>)}
          </select></label>}
        </div>
      </>}
      {showSpecs && <>
        <div className="inv-grid" key={templateId + oltVendor + (networkReference?.model??'')}>
          <label>Fabricante<input name="vendor" maxLength={180} onChange={e=>setManualIdentity(current=>({...current,vendor:e.target.value}))} readOnly={kind === 'olt' && Boolean(equipmentTemplate)} defaultValue={equipmentTemplate?.vendor ?? (record && 'vendor' in record ? record.vendor ?? '' : networkReference?.vendor ?? oltVendor)} /></label>
          <label>Modelo<input name="model" maxLength={180} onChange={e=>setManualIdentity(current=>({...current,model:e.target.value}))} readOnly={kind === 'olt' && Boolean(equipmentTemplate)} defaultValue={equipmentTemplate?.model ?? (record && 'model' in record ? record.model ?? '' : networkReference?.model ?? '')} /></label>
        </div>
        {['olt','switch','router'].includes(kind) && !isImportedMount && <label>Altura no rack (U)<input type="number" min={1} max={60}
          value={actualRackHeight} readOnly={Boolean(equipmentTemplate?.rack_height_u)}
          onChange={event => setManualRackHeight(event.target.value)} /></label>}
        {['olt','switch','router'].includes(kind) && isImportedMount && <p className="inv-muted">Altura da montagem importada do NetBox.</p>}
        <label>IP de gerenciamento<input name="ipAddress" maxLength={45} defaultValue={record && 'ip_address' in record ? record.ip_address ?? '' : ''} /></label>
        <label>Número de série<input name="serial" maxLength={80} defaultValue={record && 'serial_number' in record ? record.serial_number ?? '' : ''} /></label>
      </>}
      {markerStyles.length > 0 && <label>Formato do ícone no mapa
        <select value={markerStyle ?? ''} onChange={event => setMarkerStyle((event.target.value || null) as MarkerStyle | null)}>
          <option value="">Automático pelo modelo ou categoria</option>
          {markerStyles.map(style => <option key={style} value={style}>{hardwareStyleLabel(kind, style)}</option>)}
        </select>
      </label>}
      {markerPreviewColor && <label>Cor do ícone no mapa
        <select value={markerColor ?? ''} onChange={event => setMarkerColor((event.target.value || null) as MarkerColor | null)}>
          <option value="">Padrão da categoria</option>
          {Object.entries(markerColors).map(([key, value]) => <option key={key} value={key}>{value.name}</option>)}
        </select>
        <small className="cable-color-preview">
          <i aria-hidden="true" style={{ backgroundColor: markerPreviewColor }} />
          A cor do ícone não muda os indicadores de status.
        </small>
      </label>}
      {kind === 'cto' && <label>Capacidade de saídas
        {equipmentTemplate
          ? <input value={equipmentTemplate.cto_capacity ?? ''} readOnly />
          : <input name="capacity" type="number" min={1} max={256} placeholder="Se conhecida"
              value={ctoCapacityDraft} onChange={e=>setCtoCapacityDraft(e.target.value)} />}
      </label>}
      {!record && ['dio','odf','server','patch_cord','optical_module'].includes(kind) && !equipmentTemplate &&
        <label>{kind === 'dio'||kind==='odf'?'Capacidade física (FO)':'Capacidade'}<input type="number" min={1} max={kind==='dio'||kind==='odf'?144:256}
          required value={equipmentCapacity} onChange={e=>setEquipmentCapacity(e.target.value)}/></label>}
      {isAsset && <AutomaticPortFields kind={kind}
        vendor={manualIdentity.vendor??equipmentTemplate?.vendor??networkReference?.vendor??(record && 'vendor' in record ? record.vendor : oltVendor)}
        model={manualIdentity.model??equipmentTemplate?.model??networkReference?.model??(record && 'model' in record ? record.model : null)}
        template={equipmentTemplate??(record && 'template_id' in record?equipmentTemplates.find(t=>t.id===record.template_id):undefined)}
        capacity={record && 'capacity' in record?record.capacity:Number(equipmentCapacity)||null}
        ctoCapacity={Number(ctoCapacityDraft)||null} existingCount={record?data.ports.filter(p=>p.asset_id===record.id).length:0} existingAsset={Boolean(record)}/>}
      {isCable && !record && <>
        {!cableTemplate && <label>Quantidade de fibras<input name="strands" type="number" min={1} max={864} required value={strandCount} onChange={event => setStrandCount(event.target.value)} /></label>}
        <label>Postes do traçado<select value="" onChange={(event) => {
          if (event.target.value) setPoles([...poles, Number(event.target.value)]);
        }}>
          <option value="">Adicionar poste em ordem de passagem</option>
          {data.assets.filter(({ kind, id }) => kind === 'pole' && !poles.includes(id))
            .map(({ id, code }) => <option key={id} value={id}>{code}</option>)}
        </select></label>
        {poles.length > 0 && <ol className="inv-chips">{poles.map((id, index) => <li key={id}>
          <button type="button" onClick={() => setPoles(poles.filter((pole) => pole !== id))}
            title="Remover poste">{index + 1}. {data.assets.find((asset) => asset.id === id)?.code} <X size={12} /></button>
        </li>)}</ol>}
      </>}
      {kind === 'customer' && !record && <>
        <label>Porta da ONU<select value={ontPort} onChange={(event) => setOntPort(event.target.value)}>
          <option value="">Vincular serviço depois</option>
          {data.ports.filter((port) => port.kind === 'optical' && port.direction === 'in' && data.assets.some(({ id, kind }) => id === port.asset_id && kind === 'ont'))
            .map((port) => <option key={port.id} value={port.id}>{portLabel(port, data)}</option>)}
        </select></label>
        {ontPort && <div className="inv-grid">
          <label>Código do serviço<input name="service" maxLength={80} required /></label>
          <label>Login PPPoE<input name="login" maxLength={180} required /></label>
        </div>}
      </>}
      <label>Documentação<textarea name="notes" rows={3} maxLength={8000} defaultValue={record?.notes ?? ''} placeholder="Identificação em campo, referência técnica ou observações" /></label>
      {failure && <p className="inv-error" role="alert">{failure}</p>}
      <div className="inv-actions"><button type="button" className="inv-secondary" onClick={onCancel}>Cancelar</button>
        <button className="inv-primary" type="submit" disabled={pending}><Save size={16} /> {pending ? 'Salvando…' : 'Salvar cadastro'}</button></div>
    </form>
  );
}
