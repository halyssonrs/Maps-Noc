import { stableNetworkScope, type NetworkScope } from './mapPerformance';
import { maintenanceFeatures } from './maintenanceLayer';
import { incidentCtoFeatures } from './incidentGeography';
import { cableMapPalette } from './cableMapColors';
import {
  Activity, Database, Eye, FlaskConical, Gauge, Box, Cable, Check, ChevronRight, CircleDot, ClipboardList, Crosshair, GitFork, House, Layers3, MapPin,
  Minus, MoveRight, Network, Pencil, PlugZap, Plus, Radio, Route, Ruler, Server, SquareTerminal, Trash2, Undo2, Upload, UserRound, UtilityPole, X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import type { FeatureCollection } from 'geojson';
import { assets, categories, connections, type Coordinate, type NetworkKind, type SearchResult } from './data';
import { formatDistance, maxImportFeatures, readGeodata, routeLength } from './geography';
import { CableRouteTools } from './CableRouteTools';
import { MapCanvas, type BaseStatus, type MapActions, type Selection } from './MapCanvas';
import { ArchiveDialog, TrashPanel, type DeletionTarget, type DeletableEntity } from './deletionUi';
import { BaseSwitcher } from './BaseSwitcher';
import { demoEnabled } from './demoMode';
import { initialBase, type BaseId } from './basemap';
import type { ImportLayer, Path } from './mapLayers';
import { SearchBox } from './SearchBox';
import { CorrelationPanel } from './CorrelationPanel';
import { RadiusPanel } from './RadiusPanel';
import { NetBoxPanel } from './NetBoxPanel';
import { netboxRequest, type NetBoxPeriodicStatus } from './netbox';
import { NocPanel } from './NocPanel';
import { backboneTrafficFrame } from './backboneTraffic';
import { PreventiveMapPanel } from './PreventiveOptics';
import { IncidentHeatmapPanel } from './IncidentHeatmapPanel';
import { OpticalSandbox } from './OpticalSandbox';
import { noFilters, sliceNoc, useNocStream, type MapState, type RecordedIncident } from './noc';
import { InventoryPanel, type MapRegistration } from './InventoryPanel';
import { PopWorkspace } from './PopWorkspace';
import { inventoryScopeOptions, scopeInventory, wholeInventory } from './inventoryScope';
import { PortDetail } from './PortDetail';
import { StateBadge, ZabbixPanel } from './ZabbixPanel';
import { zabbixRequest, type Status } from './monitoring';
import type { EditableRecord, MapPick } from './InventoryForm';
import { networkFrom, nearestPole, requestInventory, searchInventory, traceGeometry, type Inventory, type InventoryKind, type CableRecord, type Trace } from './inventory';

const IntegrationCenter = lazy(() => import('./IntegrationCenter'));

const icons = {
  pop: House, splitter: GitFork, ont: Box, fiber: Cable, backbone: Network,
  pole: UtilityPole, cto: SquareTerminal, splice: GitFork, customer: UserRound, equipment: Box,
};
const registrationTools = [
  { kind: 'pop', name: 'POP', icon: House },
  { kind: 'pole', name: 'Poste', icon: UtilityPole },
  { kind: 'olt', name: 'OLT', icon: Server },
  { kind: 'cto', name: 'CTO', icon: SquareTerminal },
  { kind: 'splice', name: 'Caixa de emenda', icon: Box },
  { kind: 'splitter', name: 'Splitter', icon: GitFork },
  { kind: 'ont', name: 'ONU', icon: Box },
  { kind: 'odf', name: 'DIO', icon: Server },
  { kind: 'switch', name: 'Switch', icon: Network },
  { kind: 'customer', name: 'Cliente', icon: UserRound },
  { kind: 'cable', name: 'Cabo', icon: Cable },
] as const;
const mapRegistrationTools = [
  { kind: 'pole', name: 'Poste', icon: UtilityPole },
  { kind: 'cto', name: 'CTO', icon: SquareTerminal },
  { kind: 'splice', name: 'Caixa de emenda', icon: Box },
  { kind: 'splitter', name: 'Splitter', icon: GitFork },
  { kind: 'cable', name: 'Cabo óptico', icon: Cable },
  { kind: 'cable', name: 'Reserva técnica', icon: Ruler, focusReserve: true },
  { kind: 'customer', name: 'Cliente', icon: UserRound },
] as const;
const demoKinds: NetworkKind[] = ['pop', 'splitter', 'ont', 'fiber', 'backbone'];
const baseLabels: Record<BaseStatus, string> = {
  loading: 'Carregando cartografia', online: 'OpenFreeMap', offline: demoEnabled ? 'Base esquemática local' : 'Sem cartografia externa', unavailable: 'Mapa indisponível',
};
const emptySelection: Selection | null = null;
const EngineeringPanel = lazy(() => import('./EngineeringPanel').then(module => ({ default: module.EngineeringPanel })));
const CableDiagram = lazy(() => import('./CableDiagram').then(module => ({ default: module.CableDiagram })));
const SpliceEditor = lazy(() => import('./SpliceEditor').then(module => ({ default: module.SpliceEditor })));

export function App({ role }: { role?: 'admin' | 'operator' | 'viewer' } = {}) {
  const [visible, setVisible] = useState<Record<NetworkKind, boolean>>({
    pop: true, equipment: true, splitter: true, ont: true, fiber: true, backbone: true, pole: true, cto: true, splice: true, customer: false,
  });
  const [clustering, setClustering] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const [imports, setImports] = useState<ImportLayer[]>([]);
  const [geogridPreview, setGeogridPreview] = useState<FeatureCollection | null>(null);
  const [paths, setPaths] = useState<Path[]>([]);
  const [draft, setDraft] = useState<Path | null>(null);
  const [selection, setSelection] = useState<Selection | null>(emptySelection);
  const [searchPoint, setSearchPoint] = useState<Coordinate | null>(null);
  const [baseStatus, setBaseStatus] = useState<BaseStatus>('loading');
  const [base, setBase] = useState<BaseId>(() => initialBase());
  const [zoom, setZoom] = useState(13.55);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [importing, setImporting] = useState(false);
  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [trafficEnabled, setTrafficEnabled] = useState(false);
  const [preventiveOpen, setPreventiveOpen] = useState(false);
  const [preventivePreview, setPreventivePreview] = useState<FeatureCollection | null>(null);
  const [heatmapOpen, setHeatmapOpen] = useState(false);
  const [heatmapPreview, setHeatmapPreview] = useState<FeatureCollection | null>(null);
  const [engineeringOpen, setEngineeringOpen] = useState(false);
  const [engineeringMinimized, setEngineeringMinimized] = useState(false);
  const [engineeringMarker, setEngineeringMarker] = useState<{ point: Coordinate; label: string } | null>(null);
  const [simulationPreview, setSimulationPreview] = useState<{ cableIds: number[]; ctoIds: number[] } | null>(null);
  const [nocOpen, setNocOpen] = useState(false);
  const [nocFilters, setNocFilters] = useState(noFilters);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [gisScope, setGisScope] = useState(wholeInventory);
  const [editLocation, setEditLocation] = useState(false);
  const [registration, setRegistration] = useState<MapRegistration>();
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<DeletionTarget | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; selection: Selection } | null>(null);
  const [popWorkspaceId, setPopWorkspaceId] = useState<number | null>(null);
  const [spliceEditorId, setSpliceEditorId] = useState<number | null>(null);
  const [spliceReloadKey, setSpliceReloadKey] = useState(0);
  const [spliceView, setSpliceView] = useState<'editor' | 'sheet'>('editor');
  const [spliceFiberId, setSpliceFiberId] = useState<number>();
  const [cableView, setCableView] = useState<{ id: number; fiberId?: number; autoTrace?: boolean } | null>(null);
  const [spliceTrace, setSpliceTrace] = useState<FeatureCollection | null>(null);
  const [correlationOpen, setCorrelationOpen] = useState(false);
  const [radiusOpen, setRadiusOpen] = useState(false);
  const [monitoringOpen, setMonitoringOpen] = useState(false);
  const [netboxOpen, setNetboxOpen] = useState(false);
  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  const [initialHost, setInitialHost] = useState<string | null>(null);
  const [monitoring, setMonitoring] = useState<Status | null>(null);
  const [monitoringAvailable, setMonitoringAvailable] = useState(true);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const pendingCtos = inventory?.pending_ctos;
  const mapImports = useMemo<ImportLayer[]>(() => {
    const layers: ImportLayer[] = [...imports];
    if (geogridPreview) layers.push({ id: 'geogrid-preview', name: 'Prévia GeoGrid', data: geogridPreview, visible: true });
    else if (pendingCtos?.length && visible.cto) layers.push({ id: 'geogrid-pending', name: 'CTO pendente de poste', visible: true,
      data: { type: 'FeatureCollection', features: pendingCtos.map(row => ({
        type: 'Feature', geometry: row.geometry, properties: { name: row.code, preview_status: 'pending' },
      })) },
    });
    if (engineeringOpen && engineeringMarker) layers.push({
      id: 'engineering-marker', name: engineeringMarker.label, visible: true,
      data: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: {type: 'Point', coordinates: engineeringMarker.point},
        properties: { name: engineeringMarker.label } }] }
    });
    if (engineeringOpen && simulationPreview && inventory && !geogridPreview) {
      const cableIds = new Set(simulationPreview.cableIds);
      const ctoIds = new Set(simulationPreview.ctoIds);
      layers.push({ id: 'engineering-simulation', name: 'SIMULAÇÃO de rompimento', visible: true,
        data: { type: 'FeatureCollection', features: [
          ...inventory.cables.filter(cable => cableIds.has(cable.id)).map(cable => ({
            type: 'Feature' as const, geometry: cable.geometry, properties: { name: 'SIMULAÇÃO · ' + cable.code } })),
          ...inventory.assets.filter(asset => asset.kind === 'cto' && ctoIds.has(asset.id) && asset.geometry?.coordinates &&
            !(asset.geometry.coordinates[0] === 0 && asset.geometry.coordinates[1] === 0)).map(asset => ({
            type: 'Feature' as const, geometry: asset.geometry!, properties: { name: 'SIMULAÇÃO · ' + asset.code } })),
        ] } });
    }
    return layers;
  }, [geogridPreview, imports, pendingCtos, visible.cto, engineeringOpen, simulationPreview, engineeringMarker, inventory]);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [inventoryError, setInventoryError] = useState('');
  const [portDetailId, setPortDetailId] = useState<number | null>(null);
  const [trace, setTrace] = useState<Trace | null>(null);
  const [picker, setPicker] = useState<MapPick | null>(null);
  const map = useRef<MapActions>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useRef(0);
  const loadingInventory = useRef<Promise<void> | null>(null);
  const monitoringRequest = useRef(false);

  useEffect(() => { if (!inventoryOpen) setGeogridPreview(null); }, [inventoryOpen]);

  useEffect(() => {
    if (geogridPreview) map.current?.fit(geogridPreview);
  }, [geogridPreview]);

  const reloadInventory = useCallback(() => {
    if (loadingInventory.current) return loadingInventory.current;
    setInventoryLoading(true);
    setInventoryError('');
    const load = requestInventory<Inventory>('', { signal: AbortSignal.timeout(7500) })
      .then((data) => setInventory({
        ...data, equipment_templates: data.equipment_templates ?? [], cable_templates: data.cable_templates ?? [],
      }))
      .catch(() => setInventoryError('API do inventário indisponível. Inicie o perfil inventory do Docker Compose e tente novamente.'))
      .finally(() => { loadingInventory.current = null; setInventoryLoading(false); });
    loadingInventory.current = load;
    return load;
  }, []);

  useEffect(() => { void reloadInventory(); }, [reloadInventory]);
  const [netboxPeriodic, setNetboxPeriodic] = useState<NetBoxPeriodicStatus | null>(null);
  const lastNetboxUpdate = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (role === 'viewer') return;
    let active = true;
    let busy = false;
    async function poll() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const info = await netboxRequest<NetBoxPeriodicStatus>('/periodic', {signal: AbortSignal.timeout(5000)});
        if (!active || typeof info?.interval_seconds !== 'number' || !Array.isArray(info.pending)) return;
        setNetboxPeriodic(info);
        if (info.last_update && lastNetboxUpdate.current !== info.last_update) {
          // The initial inventory fetch may still be running. Refresh after it
          // completes, so the first observed checkpoint cannot be lost.
          if (loadingInventory.current) await loadingInventory.current;
          if (active) await reloadInventory();
        }
        lastNetboxUpdate.current = info.last_update;
      } catch { if (active) setNetboxPeriodic(null); }
      finally { busy = false; }
    }
    void poll();
    const timer = window.setInterval(poll, 30_000);
    document.addEventListener('visibilitychange', poll);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [role, reloadInventory]);


  const reloadMonitoring = useCallback(() => {
    if (monitoringRequest.current) return;
    monitoringRequest.current = true;
    void zabbixRequest<Status>('/status', { signal: AbortSignal.timeout(6500) }).then((data) => {
      setMonitoring(data); setMonitoringAvailable(true);
    }).catch(() => {
      setMonitoringAvailable(false);
      const now = Date.now() / 1000;
      setMonitoring((current) => current && {
        ...current, assets: current.assets.map((item) => item.observed_at && now - item.observed_at > 180 && item.status !== 'unavailable'
          ? { ...item, status: 'stale' } : item),
      });
    }).finally(() => { monitoringRequest.current = false; });
  }, []);

  const noc = useNocStream(Boolean(inventory) || nocOpen);
  const nocData = noc.snapshot;
  const [faultPon, setFaultPon] = useState<number | null>(null);
  const [incidentFocus, setIncidentFocus] = useState<RecordedIncident | null>(null);
  const deepLink = useMemo(() => new URLSearchParams(window.location.search).get('incidente'), []);
  useEffect(() => {
    if (!deepLink || !/^[1-9][0-9]{0,17}$/.test(deepLink) || role === 'viewer') return;
    const cancel = new AbortController();
    fetch(`/api/v1/noc/incidents/${deepLink}`, { signal: cancel.signal, credentials: 'same-origin' })
      .then(response => {
        if (!response.ok) throw new Error();
        return response.json() as Promise<RecordedIncident>;
      })
      .then(incident => { setIncidentFocus(incident); setNocOpen(true); })
      .catch(() => { if (!cancel.signal.aborted) setNotice({ text: 'Não foi possível abrir o incidente deste link.', error: true }); });
    return () => cancel.abort();
  }, [deepLink, role]);
  const nocView = useMemo(() => nocData ? sliceNoc(nocData, nocFilters) : null, [nocData, nocFilters]);
  const suspectFeatures = useCallback((ponId: number | null): FeatureCollection => {
    const rows = nocView?.localizations.filter(row => ponId === null || row.pon_id === ponId) ?? [];
    const candidateIds = new Set(rows.flatMap(row => row.candidates.map(item => item.cable_id)));
    const cables: FeatureCollection['features'] = (inventory?.cables ?? []).filter(cable => candidateIds.has(cable.id))
      .map(cable => ({ type: 'Feature', geometry: cable.geometry, properties: { cable_id: cable.id, cable: cable.code } }));
    // The live overlay contains only physical network assets, even with the
    // customer inventory layer manually enabled.
    return { type: 'FeatureCollection', features: [...cables, ...incidentCtoFeatures(inventory, rows)] };
  }, [nocView, inventory]);
  const savedSuspects = useMemo<FeatureCollection | null>(() => {
    if (!incidentFocus) return null;
    const ids = new Set(incidentFocus.candidates.map(item => item.cable_id));
    const cables: FeatureCollection['features'] = (inventory?.cables ?? []).filter(cable => ids.has(cable.id))
      .map(cable => ({ type: 'Feature', properties: { cable_id: cable.id, archived_incident: Boolean(incidentFocus.resolved_at) },
        geometry: cable.geometry }));
    const ctos = new Set(incidentFocus.ctos);
    const impactCtoIds = new Set(incidentFocus.impact?.ctos.map(box => box.id));
    const boxes: FeatureCollection['features'] = (inventory?.assets ?? []).filter(asset =>
      asset.kind === 'cto' && (incidentFocus.impact ? impactCtoIds.has(asset.id) : ctos.has(asset.code)) && asset.geometry?.coordinates &&
      !(asset.geometry.coordinates[0] === 0 && asset.geometry.coordinates[1] === 0))
      .map(asset => ({ type: 'Feature', geometry: asset.geometry!, properties: {
        cto_id: asset.id, geo_kind: 'cto',
        geo_status: incidentFocus.impact?.ctos.find(box => box.id === asset.id)?.status ?? 'affected',
        archived_incident: Boolean(incidentFocus.resolved_at),
      } }));
    return { type: 'FeatureCollection', features: [...cables, ...boxes] };
  }, [incidentFocus, inventory?.cables, inventory?.assets]);
  useEffect(() => {
    if (savedSuspects?.features.length) map.current?.fit(savedSuspects);
  }, [savedSuspects]);
  const mapSuspects = useMemo(() => role === 'viewer' ? null : savedSuspects ??
    (noc.state === 'live' ? suspectFeatures(faultPon) : null), [savedSuspects, noc.state, role, suspectFeatures, faultPon]);
  function closeEngineering() {
    setEngineeringOpen(false); setEngineeringMinimized(false); setSimulationPreview(null); setEngineeringMarker(null);
  }
  useEffect(() => {
    if (engineeringOpen && (inventoryOpen || nocOpen || monitoringOpen || radiusOpen || correlationOpen || sandboxOpen || netboxOpen || integrationsOpen || popWorkspaceId !== null || spliceEditorId !== null || cableView !== null || picker || editLocation)) {
      closeEngineering();
    }
  }, [engineeringOpen, inventoryOpen, nocOpen, monitoringOpen, radiusOpen, correlationOpen, sandboxOpen, netboxOpen, integrationsOpen, popWorkspaceId, spliceEditorId, cableView, picker, editLocation]);
  function revealEngineeringMap() {
    setDrawer(false);
    if (!window.matchMedia('(min-width: 1120px)').matches) setEngineeringMinimized(true);
  }
  function locateEngineeringPoint(point: Coordinate, label = "Ponto selecionado de engenharia") {
    if (!point.every(Number.isFinite) || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90 ||
      (point[0] === 0 && point[1] === 0)) {
      setNotice({ text: 'Coordenada de engenharia indisponível; confira o cadastro.', error: true });
      return;
    }
    setEngineeringMarker({ point, label }); setSelection(null); revealEngineeringMap(); map.current?.locate(point);
  }
  function locateEngineeringCable(id: number) {
    const cable = inventory?.cables.find(row => row.id === id);
    if (!cable) return;
    revealEngineeringMap();
    map.current?.fit({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: cable.geometry, properties: { name: cable.code } }] });
  }
  function locateEngineeringAsset(id: number) {
    const asset = inventory?.assets.find(row => row.id === id && row.kind !== 'ont');
    if (asset?.geometry?.coordinates) locateEngineeringPoint(asset.geometry.coordinates);
  }
  const engineeringLayer = mapImports.find(layer => layer.id === 'engineering-simulation');
  useEffect(() => {
    if (simulationPreview && engineeringLayer?.data.features.length) map.current?.fit(engineeringLayer.data);
  }, [simulationPreview, engineeringLayer]);
    function locateFault(ponId: number) {
    setIncidentFocus(null);
    setFaultPon(ponId);
    setVisible(current => ({ ...current, customer: false }));
    const features = suspectFeatures(ponId);
    if (features.features.length) {
      if (!window.matchMedia('(min-width: 1120px)').matches) setNocOpen(false);
      map.current?.fit(features);
    }
  }
  useEffect(() => {
    if (integrationsOpen && (inventoryOpen || nocOpen || monitoringOpen || radiusOpen || correlationOpen ||
        sandboxOpen || netboxOpen || (engineeringOpen && !engineeringMinimized) ||
        popWorkspaceId !== null || spliceEditorId !== null || cableView !== null || picker || editLocation || trashOpen)) {
      setIntegrationsOpen(false);
    }
  }, [integrationsOpen, inventoryOpen, nocOpen, monitoringOpen, radiusOpen, correlationOpen,
    sandboxOpen, netboxOpen, engineeringOpen, engineeringMinimized, popWorkspaceId, spliceEditorId,
    cableView, picker, editLocation, trashOpen]);

  const monitorActive = Boolean(inventory) || monitoringOpen;
  useEffect(() => {
    if (!monitorActive) return;
    reloadMonitoring();
    const timer = window.setInterval(reloadMonitoring, 15_000);
    return () => window.clearInterval(timer);
  }, [monitorActive, reloadMonitoring]);

  const operational = useMemo(() => new Map(monitoring?.assets.map((item) => [item.asset_id, item])), [monitoring]);
  const project = inventory?.projects?.find(row => row.id === projectId);
  const filterOptions = useMemo(() => inventory ? inventoryScopeOptions(inventory, gisScope) : null, [inventory, gisScope]);
  const scopedInventory = useMemo(() => inventory ? scopeInventory(inventory, gisScope) : inventory, [inventory, gisScope]);
  const inventoryForMap = useMemo(() => {
    const inventory = scopedInventory;
    if (!inventory || !project) return inventory;
    return {
      ...inventory,
      sites: inventory.sites.filter(site => site.id === project.site_id),
      assets: inventory.assets.filter(row => row.project_id === project.id),
      cables: inventory.cables.filter(row => row.project_id === project.id),
      customers: inventory.customers.filter(row => row.project_id === project.id),
      backbone: [],
    };
  }, [scopedInventory, project]);
  const [maintenanceNow, setMaintenanceNow] = useState(0);
  useEffect(() => {
    if (!nocOpen || noc.state !== 'live' || !nocData?.maintenance?.length || nocData.maintenance_at == null) return;
    const received = performance.now();
    const evaluated = nocData.maintenance_at;
    const validUntil = evaluated + 25;
    let timer = 0;
    const tick = () => {
      const now = evaluated + (performance.now() - received) / 1000;
      setMaintenanceNow(now);
      if (now >= validUntil) return;
      const end = Math.min(validUntil, ...(nocData.maintenance ?? []).map(row => row.ends_at).filter(at => at > now));
      timer = window.setTimeout(tick, (end - now) * 1000 + 10);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [nocOpen, noc.state, nocData?.maintenance, nocData?.maintenance_at]);
  const activeMaintenance = useMemo(() => !nocOpen || noc.state !== 'live' || !nocData?.maintenance ||
    nocData.maintenance_at == null || maintenanceNow < nocData.maintenance_at || maintenanceNow >= nocData.maintenance_at + 25
    ? [] : nocData.maintenance.filter(row => row.cancelled_at === null && row.starts_at <= maintenanceNow && row.ends_at > maintenanceNow),
    [nocOpen, noc.state, nocData?.maintenance, nocData?.maintenance_at, maintenanceNow]);
  const maintenanceMap = useMemo(() => inventoryForMap && nocData && nocView
    ? maintenanceFeatures(inventoryForMap, nocData, nocView, activeMaintenance, visible)
    : null, [inventoryForMap, nocData, nocView, activeMaintenance, visible]);
  const mapShowCustomers = visible.customer && !nocOpen;
  // The live snapshot changes even when the selected region hasn't changed.
  // Compare only membership so those updates can retain spatial projection.
  const mapScopeCache = useRef<NetworkScope | null>(null);
  const mapScope = useMemo(() => {
    const next = nocView?.scoped ? {
      sites: nocView.sites, assets: nocView.assets, customers: new Set(nocView.customers.keys()), cables: nocView.cables,
      backbone: new Set(nocView.backbone.map(link => link.id)),
    } : null;
    const stable = stableNetworkScope(mapScopeCache.current, next);
    mapScopeCache.current = stable;
    return stable;
  }, [nocView]);
  const network = useMemo(() => {
    const inventory = inventoryForMap;
    if (!inventory) return demoEnabled && !role ? undefined : { nodes: [], lines: [] };
    const projected = mapScope ? {
      ...inventory,
      sites: inventory.sites.filter(row => mapScope.sites.has(row.id)),
      assets: inventory.assets.filter(row => mapScope.assets.has(row.id)),
      customers: mapShowCustomers ? inventory.customers.filter(row => mapScope.customers.has(row.id)) : [],
      cables: inventory.cables.filter(row => mapScope.cables.has(row.id)),
      backbone: inventory.backbone.filter(row => mapScope.backbone.has(row.id)),
    } : inventory;
    return networkFrom(projected, undefined, undefined, mapShowCustomers);
  }, [inventoryForMap, role, mapScope, mapShowCustomers]);
  const networkStatus = useMemo(() => {
    const status = new Map<number, MapState>([...operational].map(([id, item]) => [id, item.status]));
    if (!nocData || !nocView) return status;
    function visibleState(state: MapState): MapState {
      return noc.state === 'live' || state === 'unavailable' ? state : 'stale';
    }
    for (const [id, state] of Object.entries(nocData.asset_states)) status.set(Number(id), visibleState(state));
    for (const cto of nocView.ctos) if (cto.down) status.set(cto.id, visibleState('affected'));
    return status;
  }, [operational, nocData, nocView, noc.state]);
  const trafficGeometry = useMemo(() => {
    if (!inventoryForMap) return [];
    const inScope = new Set(nocView?.backbone.map(link => link.id));
    return nocView?.scoped ? inventoryForMap.backbone.filter(link => inScope.has(link.id)) : inventoryForMap.backbone;
  }, [inventoryForMap, nocView]);
  const traffic = useMemo(() => trafficEnabled && visible.backbone && role !== 'viewer'
    ? backboneTrafficFrame(nocData, noc.state, trafficGeometry) : null,
    [trafficEnabled, visible.backbone, role, nocData, noc.state, trafficGeometry]);
  const heatmap = useMemo<FeatureCollection | null>(() => {
    if (!heatmapPreview || !inventoryForMap || role === 'viewer') return null;
    const scope = new Set(inventoryForMap.assets.filter(asset => asset.kind === 'cto' &&
      (!nocView?.scoped || nocView.assets.has(asset.id))).map(asset => asset.id));
    return { type: 'FeatureCollection', features: heatmapPreview.features.filter(feature =>
      scope.has(Number(feature.properties?.cto_id))) };
  }, [heatmapPreview, inventoryForMap, nocView, role]);
  const preventiveLayer = useMemo<FeatureCollection | null>(() => {
    if (!preventiveOpen || !preventivePreview || !visible.cto || !inventoryForMap || role === 'viewer') return null;
    const scope = new Set(inventoryForMap.assets.filter(asset => asset.kind === 'cto' &&
      (!nocView?.scoped || nocView.assets.has(asset.id))).map(asset => asset.id));
    return { type: 'FeatureCollection', features: preventivePreview.features.filter(feature =>
      scope.has(Number(feature.properties?.cto_id))) };
  }, [preventiveOpen, preventivePreview, visible.cto, inventoryForMap, nocView, role]);
  const inventoryResults = useMemo(() => inventoryForMap ? searchInventory(inventoryForMap) : demoEnabled && !role ? undefined : [], [inventoryForMap, role]);
  const tracedFeatures = useMemo(() => spliceTrace ?? (trace ? traceGeometry(trace) : null), [trace, spliceTrace]);
  const traceSeed = spliceTrace?.features.find(feature => feature.properties?.trace_seed)?.properties;
  const traceGaps = useMemo(() => spliceTrace?.features.flatMap(feature => feature.geometry.type === 'Point' && feature.properties?.kind === 'trace-gap'
    ? [{ label: String(feature.properties.label), reason: String(feature.properties.reason), id: Number(feature.properties.port_id),
      point: feature.geometry.coordinates as Coordinate }] : []) ?? [], [spliceTrace]);
  const cableTerminals = useMemo(() => new Set(inventory?.assets.filter(asset => asset.kind === 'cto' || asset.kind === 'splice').map(asset => asset.id)), [inventory?.assets]);
  const spliceBox = inventory?.assets.find(asset => asset.id === spliceEditorId);
  const diagramCable = inventory?.cables.find(cable => cable.id === cableView?.id);
  const showingDemo = demoEnabled && !role && !inventory;
  const layerCategories = showingDemo ? categories.filter(({ id }) => demoKinds.includes(id)) : categories;
  const layerCounts = useMemo(() => {
    const counts = new Map<NetworkKind, number>();
    for (const { properties } of [...(network?.nodes ?? assets), ...(network?.lines ?? connections)]) {
      counts.set(properties.kind, (counts.get(properties.kind) ?? 0) + 1);
    }
    if (inventoryForMap && (!visible.customer || nocOpen)) {
      // Counts use the same scope without constructing GeoJSON or reading coordinates.
      const customers = nocView?.scoped
        ? inventoryForMap.customers.reduce((total, row) => total + Number(nocView.customers.has(row.id)), 0)
        : inventoryForMap.customers.length;
      counts.set('customer', customers);
    }
    return counts;
  }, [network, inventoryForMap, nocView, visible.customer, nocOpen]);

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setDraft(null);
        setDrawer(false);
        setPicker(null);
        setPopWorkspaceId(null);
        setEditLocation(false);
        setContextMenu(null);
        setGeogridPreview(null);
        setEngineeringOpen(false); setEngineeringMinimized(false); setSimulationPreview(null); setEngineeringMarker(null);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function locate(result: SearchResult) {
    setSearchPoint(result.coordinate);
    setSelection({ name: result.label, detail: result.detail });
    setDrawer(false);
    map.current?.locate(result.coordinate);
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || importing) return;
    setImporting(true);
    setNotice(null);
    try {
      const data = await readGeodata(file);
      const currentCount = imports.reduce((sum, layer) => sum + layer.data.features.length, 0);
      if (currentCount + data.features.length > maxImportFeatures) {
        throw new Error('O mapa comporta até 10.000 feições importadas. Remova uma camada para liberar espaço.');
      }
      const layer = { id: `import-${id.current++}`, name: file.name, data, visible: true };
      setImports((current) => [...current, layer]);
      setDrawer(false);
      setNotice({ text: `${file.name} · ${data.features.length} ${data.features.length === 1 ? 'feição importada' : 'feições importadas'}` });
      map.current?.fit(data);
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Não foi possível importar o arquivo.', error: true });
    } finally {
      setImporting(false);
    }
  }

  function start(kind: Path['kind']) {
    setSelection(null);
    setDraft((current) => current?.kind === kind ? null : { id: 'draft', kind, points: [] });
  }

  function finish() {
    if (!draft || draft.points.length < 2) return;
    const saved = { ...draft, id: `path-${id.current++}` };
    setPaths((current) => [...current.filter((path) => saved.kind !== 'measure' || path.kind !== 'measure'), saved]);
    setDraft(null);
  }

  function vertex(point: Coordinate) {
    setDraft((current) => {
      const last = current?.points.at(-1);
      if (!current || (last?.[0] === point[0] && last[1] === point[1])) return current;
      return { ...current, points: [...current.points, point] };
    });
  }

  function toggle(kind: NetworkKind) {
    if (selection?.kind === kind) setSelection(null);
    setVisible((current) => ({ ...current, [kind]: !current[kind] }));
  }

  function openMonitoring(host: string | null) {
    setSandboxOpen(false); setNocOpen(false); setNocFilters(noFilters); setCorrelationOpen(false); setRadiusOpen(false); setInitialHost(host); setDrawer(false); setPicker(null); setInventoryOpen(false); setMonitoringOpen(true);
    reloadMonitoring();
  }

  function registerOnMap(kind: InventoryKind, options: { focusReserve?: boolean } = {}) {
    setEditLocation(false);
    setSelection(null);
    setDrawer(false);
    setDraft(null);
    setInventoryOpen(false);
    setNocOpen(false);
    setNocFilters(noFilters);
    setRadiusOpen(false);
    setMonitoringOpen(false);
    setCorrelationOpen(false);
    setSandboxOpen(false);
    function finishRegistration(geometry: Omit<MapRegistration, 'kind'> & { mountId?: number }) {
      setRegistration({ kind, ...geometry, focusReserve: options.focusReserve });
      setInventoryOpen(true);
    }
    setPicker(kind === 'cable'
      ? { kind: 'line', points: [], receive: line => finishRegistration({ line }) }
      : { kind: 'point', inventoryKind: kind, receive: (point, mountId) => finishRegistration({ point, mountId }) });
  }

  function openPop(siteId: number) {
    setPopWorkspaceId(siteId);
    setSelection(null);
    setInventoryOpen(false);
    setDrawer(false);
    setPicker(null);
    setDraft(null);
    setNocOpen(false);
    setMonitoringOpen(false);
    setCorrelationOpen(false);
    setRadiusOpen(false);
    setSandboxOpen(false);
  }

  function openBoxSheet(id: number) {
    setSelection(null); setInventoryOpen(false); setNocOpen(false); setDrawer(false);
    setSpliceFiberId(undefined); setSpliceView('sheet'); setSpliceEditorId(id);
  }

  function handleSelection(next: Selection | null) {
    setContextMenu(null);
    if (picker?.kind === 'terminal') {
      const asset = inventory?.assets.find(item => item.id === next?.assetId && (item.kind === 'cto' || item.kind === 'splice'));
      if (!asset) {
        setNotice({ text: 'Escolha uma CTO ou caixa de emenda cadastrada. Pontos pendentes não podem ser vinculados.', error: true });
        return;
      }
      picker.receive(asset.id);
      setPicker(null);
      setNotice(null);
      return;
    }
    setSelection(next);
    if (!next || !inventory || geogridPreview) return;
    if (editLocation) {
      if (!next.kind) return;
      const asset = inventory.assets.find(row => row.code === next.name &&
        (next.assetId === undefined || row.id === next.assetId));
      const site = next.kind === 'pop' ? inventory.sites.find(row => row.code === next.name) : undefined;
      const cable = next.kind === 'fiber' ? inventory.cables.find(row => row.code === next.name) : undefined;
      const customer = next.kind === 'customer' ? inventory.customers.find(row => row.code === next.name) : undefined;
      const record = site ?? cable ?? customer ?? (next.kind !== 'fiber' && next.kind !== 'customer' ? asset : undefined);
      if (!record) return;
      const kind = site ? 'pop' : cable ? 'cable' : customer ? 'customer' : asset?.kind;
      if (!kind) return;
      setSelection(null);
      setTrace(null);
      setRegistration({ kind, record });
      setEditLocation(false);
      setInventoryOpen(true);
      return;
    }
    if (next.kind === 'cto' || next.kind === 'splice') {
      const box = inventory.assets.find(asset => asset.kind === next.kind && asset.code === next.name);
      if (box) { openBoxSheet(box.id); return; }
    }
    if (next.kind === 'fiber') {
      const cable = inventory.cables.find(record => record.code === next.name);
      if (cable) { setCableView({ id: cable.id }); return; }
    }
    const site = next.kind === 'pop'
      ? inventory.sites.find(({ code }) => code === next.name)
      : next.assetId !== undefined
        ? inventory.sites.find(({ id }) => id === inventory.assets.find((asset) => asset.id === next.assetId)?.site_id)
        : undefined;
    if (site) openPop(site.id);
  }

  const pickLocation = useCallback((point: Coordinate, insertAfter?: number) => {
    if (picker?.kind === 'point') {
      const pole = picker.inventoryKind === 'cto' || picker.inventoryKind === 'splice'
        ? nearestPole(point, inventory)
        : undefined;
      picker.receive(pole?.geometry?.coordinates ?? point, pole?.id);
      setPicker(null);
    } else {
      setPicker((current) => {
        if (current?.kind !== 'line') return current;
        if (current.editing) {
          const previous = [...(current.previous ?? []).slice(-24), current.points];
          if (current.action === 'insert' && insertAfter !== undefined && current.points.length < 5000) {
            const selected = insertAfter + 1;
            return { ...current, selected, action: 'select', previous,
              points: [...current.points.slice(0, selected), point, ...current.points.slice(selected)] };
          }
          if (current.action === 'move' && current.selected !== undefined) {
            return { ...current, action: 'select', previous,
              points: current.points.map((value, index) => index === current.selected ? point : value) };
          }
          return current;
        }
        const previous = current.points.at(-1);
        if (current.points.length >= 5000 || (previous?.[0] === point[0] && previous[1] === point[1])) return current;
        return { ...current, points: [...current.points, point] };
      });
    }
  }, [picker, inventory]);

  function showGeometry(collection: FeatureCollection) {
    const wide = window.matchMedia('(min-width: 1120px)').matches;
    if (!wide) setInventoryOpen(false);
    map.current?.fit(collection);
  }

  function displayTrace(answer: Trace | null) {
    setSpliceTrace(null);
    setTrace(answer);
    if (answer?.steps.length && window.matchMedia('(min-width: 1120px)').matches) {
      map.current?.fit(traceGeometry(answer));
    }
  }

  const activeLayers = layerCategories.filter(({ id }) => visible[id]).length;
  const inspectedPath = draft ?? paths.at(-1);
  const distance = inspectedPath ? formatDistance(routeLength(inspectedPath.points)) : '';
  const selectionColor = categories.find(({ id }) => id === selection?.kind)?.color ?? '#70b1ff';
  const selectedState = selection && operational.get(selection.assetId ??
    inventory?.assets.find(({ code }) => code === selection.name)?.id ?? -1);

  function selectionTarget(selection: Selection): {
    entity: DeletableEntity; kind: InventoryKind; record: EditableRecord; id: number; code: string; name: string;
  } | null {
    if (!inventory) return null;
    if (selection.assetId !== undefined) {
      const asset = inventory.assets.find(({ id }) => id === selection.assetId);
      if (asset) return { entity: 'assets', kind: asset.kind, record: asset, id: asset.id, code: asset.code, name: asset.name };
    }
    if (selection.kind === 'pop') {
      const site = inventory.sites.find(({ code }) => code === selection.name);
      if (site) return { entity: 'sites', kind: 'pop', record: site, id: site.id, code: site.code, name: site.name };
    }
    if (selection.kind === 'customer') {
      const customer = inventory.customers.find(({ code }) => code === selection.name);
      if (customer) return { entity: 'customers', kind: 'customer', record: customer, id: customer.id, code: customer.code, name: customer.name };
    }
    if (selection.kind === 'fiber') {
      const cable = inventory.cables.find(({ code }) => code === selection.name);
      if (cable) return { entity: 'cables', kind: 'cable', record: cable, id: cable.id, code: cable.code, name: cable.name };
    }
    return null;
  }

  function targetGeometry(record: EditableRecord) {
    if (!('geometry' in record) || !record.geometry) return { point: undefined, line: undefined };
    if (record.geometry.type === 'LineString') return { point: undefined, line: record.geometry.coordinates };
    return { point: record.geometry.coordinates, line: undefined };
  }

  function visualizeTarget(selection: Selection) {
    setContextMenu(null);
    const target = selectionTarget(selection);
    if (target?.kind === 'pop') openPop(target.id);
    else if (target?.kind === 'cable') {
      setSelection(selection); setCableView({ id: target.id });
    } else {
      setSelection(selection);
      setInventoryOpen(false);
      setDrawer(false);
    }
  }

  function openCableEdit(record: CableRecord, cableMode: 'edit' | 'ends') {
    setContextMenu(null); setCableView(null); setSelection(null); setSpliceEditorId(null); setNocOpen(false);
    setDrawer(false); setPicker(null); setEditLocation(false); setInventoryOpen(true);
    setRegistration({ kind: 'cable', record, cableMode });
  }

  function editTarget(selection: Selection, mode: 'edit' | 'move') {
    const target = selectionTarget(selection);
    if (!target) {
      setNotice({ text: 'Selecione um elemento editável no mapa.', error: true });
      return;
    }
    setContextMenu(null);
    if (target.kind === 'cable' && 'route_m' in target.record && role !== 'viewer') {
      openCableEdit(target.record, 'edit'); return;
    }
    if (mode === 'move') {
      setEditLocation(true);
      setSelection(selection);
      return;
    }
    const geometry = targetGeometry(target.record);
    setRegistration({
      kind: target.kind,
      record: target.record,
      point: geometry.point,
      line: geometry.line,
      mountId: 'mount_id' in target.record ? target.record.mount_id ?? undefined : undefined,
    });
    setInventoryOpen(true);
    if (window.matchMedia('(max-width: 900px)').matches) setDrawer(true);
  }

  function deleteTarget(selection: Selection) {
    const target = selectionTarget(selection);
    if (!target) {
      setNotice({ text: 'Selecione um elemento do inventário para arquivar.', error: true });
      return;
    }
    setContextMenu(null);
    setArchiveTarget(target);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand" aria-label="SOUL Maps NOC">
          <div className="brand-mark"><Network size={22} strokeWidth={2.25} /></div>
          <span className="brand-word">SOUL <span>Maps</span></span>
          <span className="brand-tag">NOC</span>
          {!role && <span className="local-security-badge" title="Modo local de desenvolvimento: sem autenticação. Não exponha a interface na rede.">Sem login</span>}
        </div>
        <SearchBox onSelect={locate} inventoryResults={inventoryResults} inventoryOnly={Boolean(project || gisScope.site || gisScope.olt || gisScope.pon)} allowDemo={showingDemo} />
        <div className="header-actions">
          <button type="button" className="inventory-toggle" aria-expanded={inventoryOpen} onClick={() => {
            setRegistration(undefined);
            if (!inventoryOpen && !inventory) void reloadInventory();
            setSandboxOpen(false); setNocOpen(false); setNocFilters(noFilters); setDrawer(false); setPicker(null); setMonitoringOpen(false); setRadiusOpen(false); setCorrelationOpen(false); setInventoryOpen(!inventoryOpen);
          }}><ClipboardList size={16} /> Inventário</button>
          <button type="button" className="inventory-toggle" aria-label="Lixeira do inventário" aria-expanded={trashOpen}
            onClick={() => setTrashOpen(true)}><Trash2 size={16} /><span>Lixeira</span></button>
          <button type="button" className="inventory-toggle zabbix-toggle" aria-label="Zabbix" aria-expanded={monitoringOpen}
            onClick={() => monitoringOpen ? setMonitoringOpen(false) : openMonitoring(null)}><Activity size={16} /><span>Zabbix</span></button>
          <button type="button" className="inventory-toggle zabbix-toggle" aria-label="NetBox" aria-expanded={netboxOpen}
            onClick={() => {
              setSandboxOpen(false); setNocOpen(false); setNocFilters(noFilters); setDrawer(false); setPicker(null);
              setInventoryOpen(false); setMonitoringOpen(false); setRadiusOpen(false); setCorrelationOpen(false);
              setNetboxOpen(!netboxOpen);
            }}><Database size={16} /><span>NetBox</span></button>
          <button type="button" className="inventory-toggle zabbix-toggle" aria-label="RADIUS" aria-expanded={radiusOpen} onClick={() => {
            setSandboxOpen(false); setNocOpen(false); setNocFilters(noFilters); setDrawer(false); setPicker(null); setInventoryOpen(false); setMonitoringOpen(false); setCorrelationOpen(false); setRadiusOpen(!radiusOpen);
          }}><Radio size={16} /><span>RADIUS</span></button>
          <button type="button" className="inventory-toggle zabbix-toggle" aria-label="Correlação" title="Correlação" aria-expanded={correlationOpen} onClick={() => {
            setSandboxOpen(false); setNocOpen(false); setNocFilters(noFilters); setDrawer(false); setPicker(null); setInventoryOpen(false); setMonitoringOpen(false); setRadiusOpen(false); setCorrelationOpen(!correlationOpen);
          }}><GitFork size={16} /><span>Correlação</span></button>
          <button type="button" className="inventory-toggle zabbix-toggle" aria-label="Painel NOC" title="Painel NOC" aria-expanded={nocOpen} onClick={() => {
            setDrawer(false); setPicker(null); setInventoryOpen(false); setMonitoringOpen(false); setRadiusOpen(false); setCorrelationOpen(false);
            if (nocOpen) setNocFilters(noFilters);
            setSandboxOpen(false); setNocOpen(!nocOpen);
          }}><Gauge size={16} /><span>Painel NOC</span></button>
          <button type="button" className="inventory-toggle zabbix-toggle" aria-label="Sandbox óptico" title="Sandbox óptico" aria-expanded={sandboxOpen} onClick={() => {
            setDrawer(false); setPicker(null); setInventoryOpen(false); setMonitoringOpen(false); setRadiusOpen(false);
            setCorrelationOpen(false); setNocOpen(false); setNocFilters(noFilters); setSandboxOpen(!sandboxOpen);
          }}><FlaskConical size={16} /><span>Sandbox</span></button>
          <button type="button" className="inventory-toggle zabbix-toggle" aria-label="Engenharia" title="Engenharia" aria-expanded={engineeringOpen && !engineeringMinimized} onClick={() => {
            if (engineeringOpen && !engineeringMinimized) { closeEngineering(); return; }
            setDrawer(false); setPicker(null); setInventoryOpen(false); setMonitoringOpen(false); setRadiusOpen(false);
            setCorrelationOpen(false); setNocOpen(false); setSandboxOpen(false); setNetboxOpen(false); setNocFilters(noFilters);
            setPopWorkspaceId(null); setSpliceEditorId(null); setCableView(null); setEditLocation(false); setDraft(null);
            setEngineeringOpen(true); setEngineeringMinimized(false);
          }}><Route size={16} /><span>Engenharia</span></button>
          {role !== 'viewer' && <button type="button" className="inventory-toggle zabbix-toggle" aria-label="Integrações" title="Integrações" aria-expanded={integrationsOpen}
            onClick={() => {
              if (integrationsOpen) { setIntegrationsOpen(false); return; }
              setDrawer(false); setPicker(null); setInventoryOpen(false); setMonitoringOpen(false); setRadiusOpen(false);
              setCorrelationOpen(false); setNocOpen(false); setSandboxOpen(false); setNetboxOpen(false); setNocFilters(noFilters);
              setPopWorkspaceId(null); setSpliceEditorId(null); setCableView(null); setEditLocation(false); setDraft(null);
              setTrashOpen(false); closeEngineering(); setIntegrationsOpen(true);
            }}><PlugZap size={16} /><span>Integrações</span></button>}
          {showingDemo && <div className="environment"><span />Dados fictícios</div>}
        </div>
      </header>

      <div className="workspace">
        <aside id="layers-panel" className={`sidebar ${drawer ? 'sidebar-open' : ''}`} aria-label="Camadas e importação">
          <div className="sidebar-title">
            <div className="sidebar-title-icon"><Layers3 size={18} /></div>
            <div><h2>Camadas da rede</h2><p>{activeLayers} de {layerCategories.length} visíveis</p></div>
            <button className="plain-button sidebar-close" type="button" aria-label="Fechar camadas" onClick={() => setDrawer(false)}><X size={19} /></button>
          </div>
          <div className="layer-list">
            {layerCategories.map(({ id, name, color }) => {
              const Icon = icons[id];
              return (
                <label className="layer-row" key={id}>
                  <span className="layer-icon" style={{ '--layer-color': color } as CSSProperties}><Icon size={16} strokeWidth={1.9} /></span>
                  <span className="layer-name">{name}</span>
                  <span className="layer-count" aria-hidden="true">{layerCounts.get(id) ?? 0}</span>
                  <input className="switch" type="checkbox" role="switch" checked={visible[id] && !(id === 'customer' && nocOpen)} disabled={id === 'customer' && nocOpen} onChange={() => toggle(id)} />
                </label>
              );
            })}
          </div>
          <label className="group-row">
            <CircleDot size={17} className="shrink-0" />
            <span>Agrupar marcadores</span>
            <input className="switch" type="checkbox" role="switch" checked={clustering} onChange={(event) => setClustering(event.target.checked)} />
          </label>
          {role !== 'viewer' && <section className="inv-stack map-visualizations" aria-label="Visualizações operacionais">
            <h2>Visualizações operacionais</h2>
            <label className="group-row">
              <Activity size={16} /><span>Animar tráfego do backbone</span>
              <input className="switch" type="checkbox" role="switch" checked={trafficEnabled} onChange={event => setTrafficEnabled(event.target.checked)} />
            </label>
            {trafficEnabled && <p className="inv-muted">Pulsos sem direção física; apenas leituras RX/TX recentes. Dados vencidos e preferência de movimento reduzido não animam.</p>}
            <button type="button" className="inv-secondary" aria-expanded={heatmapOpen} onClick={() => {
              if (heatmapOpen) setHeatmapPreview(null);
              setHeatmapOpen(!heatmapOpen);
            }}>Visualização de falhas</button>
            {heatmapOpen && <IncidentHeatmapPanel onPreview={setHeatmapPreview} />}
            <button type="button" className="inv-secondary" aria-expanded={preventiveOpen}
              onClick={() => setPreventiveOpen(value => !value)}>Prevenção óptica</button>
            {preventiveOpen && <PreventiveMapPanel onPreview={setPreventivePreview} />}
            {Boolean(preventiveLayer?.features.length) && <p className="preventive-map-key">
              ◉ {preventiveLayer!.features.length} CTO(s) com degradação no recorte atual
            </p>}
            {heatmapPreview?.features.length && !heatmap?.features.length ? <p className="inv-muted">Nenhuma CTO com incidentes no recorte atual do mapa.</p> : null}
          </section>}
          {(monitoring || nocData) && <section className="noc-map-states" aria-label="Estados do monitoramento">
            <h2>Estado no mapa</h2>
            <div><StateBadge state="online" /><StateBadge state="offline" />
              <StateBadge state="stale" /><StateBadge state="unavailable" />
              {nocData && <><span className="noc-state" data-state="affected"><i />Impacto óptico</span>
                <span className="noc-state" data-state="high"><i />Backbone ≥ 80%</span></>}</div>
          </section>}
          {inventory && filterOptions && <section className="inv-form" aria-label="Filtros do mapa">
            <label>POP no mapa<select value={gisScope.site} onChange={e => { setTrace(null); setGisScope({ ...wholeInventory, site: e.target.value }); }}>
              <option value="">Todos</option>{inventory.sites.map(site => <option key={site.id} value={site.id}>{site.code}</option>)}
            </select></label>
            <label>OLT no mapa<select value={gisScope.olt} onChange={e => { setTrace(null); setGisScope({ ...gisScope, olt: e.target.value, pon: '' }); }}>
              <option value="">Todas</option>{filterOptions.olts.map(olt => <option key={olt.id} value={olt.id}>{olt.code}</option>)}
            </select></label>
            <label>PON no mapa<select value={gisScope.pon} onChange={e => { setTrace(null); setGisScope({ ...gisScope, pon: e.target.value }); }}>
              <option value="">Todas</option>{filterOptions.ports.map(port => <option key={port.id} value={port.id}>
                {filterOptions.olts.find(olt => olt.id === port.asset_id)?.code} · {port.label}
              </option>)}
            </select></label>
          </section>}
          {inventory && <section className="gis-map-tools" aria-label="Cadastro direto no mapa">
            <h2>Editor GIS</h2>
            <button type="button" className="inv-secondary" aria-pressed={editLocation} onClick={() => {
              setEditLocation(!editLocation);
              setDrawer(false); setSelection(null); setDraft(null); setPicker(null); setInventoryOpen(false);
              setPopWorkspaceId(null); setNocOpen(false); setMonitoringOpen(false); setRadiusOpen(false);
              setSandboxOpen(false); setCorrelationOpen(false);
            }}>Editar localização</button>
            {project && <div className="inv-record-title">
              <strong>{project.code}</strong><button className="plain-button" aria-label="Limpar projeto do mapa" onClick={() => setProjectId(null)}><X size={14} /></button>
            </div>}
            <div className="gis-tool-grid">{registrationTools.map(({ kind, name, icon: Icon }) =>
              <button type="button" className="inv-secondary" key={kind} onClick={() => registerOnMap(kind)}><Icon size={15} />{name}</button>)}</div>
          </section>}
          <section className="imports-panel" aria-labelledby="imports-title">
            <h2 id="imports-title">Camadas importadas</h2>
            {!imports.length && <p>Adicione feições ao mapa em GeoJSON ou KML.</p>}
            {imports.map(({ id, name, visible, data }) => (
              <div className="import-item" key={id}>
                <label>
                  <input type="checkbox" checked={visible} onChange={(event) => setImports((current) =>
                    current.map((layer) => layer.id === id ? { ...layer, visible: event.target.checked } : layer))} />
                  <span><strong title={name}>{name}</strong><small>{data.features.length} {data.features.length === 1 ? 'feição' : 'feições'}</small></span>
                </label>
                <button className="plain-button" type="button" aria-label={`Remover ${name}`}
                  onClick={() => { setImports((current) => current.filter((layer) => layer.id !== id)); setSelection(null); }}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            <button className="import-button" type="button" disabled={importing} onClick={() => input.current?.click()}>
              <Upload size={17} /> {importing ? 'Importando…' : 'Importar arquivo'}
            </button>
            <input ref={input} type="file" accept=".geojson,.json,.kml" aria-label="GeoJSON ou KML" className="sr-only" tabIndex={-1} onChange={importFile} />
          </section>
          <div className="sidebar-footer"><MapPin size={15} /><span>{showingDemo ? "São Paulo, Brasil" : "Inventário"}</span><span className="sidebar-footer-code">FTTH</span></div>
        </aside>

        <main className="map-panel" aria-label="Mapa da rede">
          <div className="map-header">
            <div className="map-heading">
              <div className="breadcrumbs">Operações <ChevronRight size={13} /> <span>Mapa</span></div>
              <h1>Mapa da rede</h1>
              <p>{showingDemo && <>São Paulo, SP <span>·</span> </>}FTTH / GPON</p>
            </div>
            <div className="map-tools" aria-label="Ferramentas do mapa">
              <div className="tool-group mobile-tools">
                <button type="button" title="Camadas" aria-label="Mostrar camadas" aria-controls="layers-panel" aria-expanded={drawer}
                  onClick={() => setDrawer(!drawer)}><Layers3 size={19} /></button>
              </div>
              <div className="tool-group">
                <button type="button" title="Aproximar" aria-label="Aproximar" onClick={() => map.current?.zoom(1)}><Plus size={19} /></button>
                <button type="button" title="Afastar" aria-label="Afastar" onClick={() => map.current?.zoom(-1)}><Minus size={19} /></button>
                <button type="button" title="Voltar à área da rede" aria-label="Voltar à área da rede" onClick={() => {
                  if (!demoEnabled && network && network.nodes.length + network.lines.length) {
                    map.current?.fit({ type: 'FeatureCollection', features: [...network.nodes, ...network.lines] });
                  } else map.current?.home();
                  setSearchPoint(null); setSelection(null);
                }}><Crosshair size={18} /></button>
              </div>
              <div className="tool-group draw-tools">
                <button type="button" title="Desenhar rota" aria-label="Desenhar rota" aria-pressed={draft?.kind === 'route'}
                  onClick={() => start('route')}><Route size={18} /></button>
                <button type="button" title="Medir distância" aria-label="Medir distância" aria-pressed={draft?.kind === 'measure'}
                  onClick={() => start('measure')}><Ruler size={18} /></button>
              </div>
            </div>
            <BaseSwitcher value={base} onChange={setBase} disabled={baseStatus === 'unavailable'} />
          </div>
          <section className="map-register-bar" aria-label="Cadastro de infraestrutura externa no mapa">
            <div className="map-register-head">
              <span>Cadastro no mapa</span>
              <small>CTO ou caixa de emenda: clique em um poste para preencher o suporte.</small>
            </div>
            <div className="map-register-grid">
              {mapRegistrationTools.map((tool) => {
                const Icon = tool.icon;
                return (
                  <button key={`${tool.kind}-${tool.name}`} type="button"
                    className={tool.name === 'Reserva técnica' ? 'map-register map-register-reserve' : 'map-register'}
                    onClick={() => registerOnMap(tool.kind, { focusReserve: 'focusReserve' in tool ? tool.focusReserve : false })}>
                    <Icon size={15} />{tool.name}
                  </button>
                );
              })}
            </div>
          </section>

          <div className="map-viewport">
            <MapCanvas ref={map} base={base} onBaseChange={setBase} visible={visible} clustering={clustering} imports={mapImports} paths={paths}
              draft={picker?.kind === 'line' ? { id: 'cable-draft', kind: 'route', points: picker.points, cableEdit: picker.editing, selected: picker.selected } : draft}
              network={network} networkStatus={networkStatus} trace={tracedFeatures} suspects={mapSuspects} backboneTraffic={traffic} heatmap={heatmap} preventive={preventiveLayer} maintenance={maintenanceMap} terminalPick={picker?.kind === 'terminal' ? cableTerminals : undefined}
              cableAction={picker?.kind === 'line' && picker.editing ? picker.action ?? 'select' : undefined}
              onCableVertex={(index, point) => setPicker(current => {
                if (current?.kind !== 'line' || !current.editing || index >= current.points.length) return current;
                if (!point) return { ...current, selected: index, action: 'select' };
                return { ...current, selected: index, action: 'select',
                  previous: [...(current.previous ?? []).slice(-24), current.points],
                  points: current.points.map((value, i) => i === index ? point : value) };
              })}
              onPick={picker && picker.kind !== 'terminal' ? pickLocation : null}
              searchPoint={searchPoint} onBaseStatus={setBaseStatus} onZoom={setZoom} onSelect={handleSelection}
              onVertex={vertex} onNotice={(text, error) => setNotice({ text, error })}
              onCluster={() => setNotice({ text: 'Grupo de marcadores expandido.' })}
              onContextMenu={(payload) => { if (!picker && !geogridPreview) setContextMenu(payload); }} />

            {notice && <div className={`notice ${notice.error ? 'notice-error' : ''}`} role={notice.error ? 'alert' : 'status'}>
              {!notice.error && <Check size={16} />}<span>{notice.text}</span>
              <button type="button" className="plain-button" aria-label="Fechar mensagem" onClick={() => setNotice(null)}><X size={16} /></button>
            </div>}
            {geogridPreview && <div className="pick-message geogrid-map-tools" aria-label="Prévia GeoGrid no mapa">
              <button type="button" className="inv-secondary" onClick={() => { setGeogridPreview(null); setSelection(null); }}>Voltar ao assistente</button>
              <span data-preview="ready">Apto</span><span data-preview="duplicate">Duplicado</span><span data-preview="rejected">Rejeitado</span><span data-preview="pending">Pendente de poste</span>
            </div>}
            {editLocation && !picker && <p className="pick-message" role="status">Selecione um elemento no mapa para editar sua localização.</p>}
            {picker?.kind === 'point' && <div className="pick-message" role="status">
              <Crosshair size={17} /> Selecione a posição no mapa
              <button type="button" className="plain-button" onClick={() => setPicker(null)} aria-label="Cancelar seleção no mapa"><X size={16} /></button>
            </div>}
            {picker?.kind === 'terminal' && <div className="pick-message" role="status">
              <Crosshair size={17} /> Clique na CTO ou caixa de emenda da {picker.end === 'origin' ? 'origem' : 'ponta de destino'}.
              <button type="button" className="plain-button" onClick={() => setPicker(null)} aria-label="Cancelar escolha da ponta"><X size={16} /></button>
            </div>}
            {picker?.kind === 'line' && <CableRouteTools picker={picker} onChange={setPicker} onCancel={() => setPicker(null)}
              onApply={() => { picker.receive(picker.points); setPicker(null); }} />}
            {heatmap && heatmap.features.length > 0 && <div className="failure-heatmap-key" role="region" aria-label="Legenda do mapa de calor">
              <strong>{heatmap.features.some(feature => feature.properties?.mode === "demo") ? "DEMONSTRAÇÃO · " : ""}Incidentes com CTOs afetadas · {heatmap.features.length} CTO(s) no recorte</strong>
              <div className="failure-heatmap-gradient" aria-hidden="true" /><small>Menor → maior concentração · localização atual das CTOs</small>
              <button type="button" className="plain-button" aria-label="Ocultar mapa de calor" onClick={() => { setHeatmapOpen(false); setHeatmapPreview(null); }}><X size={15} /></button>
            </div>}
            {engineeringMarker && engineeringOpen && <div className="engineering-marker-key" role="region" aria-label="Ponto de engenharia no mapa">
              <strong>{engineeringMarker.label}</strong>
              <button type="button" className="plain-button" aria-label="Limpar ponto de engenharia" onClick={() => setEngineeringMarker(null)}><X size={16} /></button>
            </div>}
            {engineeringLayer && engineeringLayer.data.features.length > 0 && <div className="engineering-map-key" role="region" aria-label="Simulação no mapa">
              <strong>SIMULAÇÃO · {engineeringLayer.data.features.length} elementos</strong><span>Sem alteração da rede real</span>
              <button type="button" className="plain-button" aria-label="Limpar simulação no mapa" onClick={() => setSimulationPreview(null)}><X size={16} /></button>
            </div>}
            {Boolean(mapSuspects?.features.length) && <div className="suspect-map-key" role="region" aria-label="Trechos de incidente no mapa">
              <i aria-hidden="true" /><span>{incidentFocus ? `Incidente #${incidentFocus.id} · ${incidentFocus.resolved_at ? 'recuperado' : 'em aberto'}` :
                faultPon === null ? 'CTOs e trechos suspeitos' : 'CTOs e trechos desta PON'}</span>
              {mapSuspects?.features.some(feature => feature.properties?.geo_status) && <>
                {mapSuspects?.features.some(feature => feature.properties?.geo_status === 'affected') && <span className="incident-geo-affected">● CTO com ONUs afetadas</span>}
                {mapSuspects?.features.some(feature => feature.properties?.geo_status === 'potential') && <span className="incident-geo-potential">● CTO possivelmente afetada</span>}
                {mapSuspects?.features.some(feature => feature.properties?.geo_status === 'mixed') && <span className="incident-geo-mixed">● CTO com ambos</span>}
              </>}
              {(faultPon !== null || incidentFocus) && <button type="button" className="plain-button"
                onClick={() => { setIncidentFocus(null); setFaultPon(null); }}>Mostrar todos</button>}
            </div>}
            {tracedFeatures?.features.length ? <section className="trace-map-badge" aria-label="Resultado do rastreio no mapa">
              <div className="trace-map-heading">
                <span><i /> {traceSeed ? `${traceSeed.cable} · FO ${traceSeed.strand}` : 'Caminho óptico'}</span>
                <button type="button" className="plain-button" onClick={() => { setTrace(null); setSpliceTrace(null); }} aria-label="Limpar caminho óptico"><X size={14} /></button>
              </div>
              {traceSeed && <small>{String(traceSeed.trace_scope)} · caminho cadastrado</small>}
              {traceGaps.length > 0 && <details className="trace-gap-list">
                <summary>{traceGaps.length} {traceGaps.length === 1 ? 'lacuna no cadastro' : 'lacunas no cadastro'}</summary>
                <ul>{traceGaps.map(gap => <li key={gap.id}>
                  <button type="button" className="plain-button" aria-label={`Localizar ${gap.label}`} onClick={() => map.current?.locate(gap.point)}>
                    {gap.label}
                  </button><small>{gap.reason}</small>
                </li>)}</ul>
              </details>}
            </section> : null}

            {draft && <section className="draft-view" aria-label={draft.kind === 'route' ? 'Desenho de rota' : 'Medição de distância'}>
              <div className="draft-head"><div>
                <h2>{draft.kind === 'route' ? 'Desenhar rota' : 'Medir distância'}</h2>
                <p>Selecione pontos no mapa.</p>
              </div><output aria-label="Distância acumulada">{distance}</output></div>
              <div className="draft-actions">
                <button type="button" onClick={() => setDraft(null)}>Cancelar</button>
                <button type="button" aria-label="Desfazer último ponto" title="Desfazer último ponto" disabled={!draft.points.length}
                  onClick={() => setDraft({ ...draft, points: draft.points.slice(0, -1) })}><Undo2 size={16} /></button>
                <button className="accent-button" type="button" disabled={draft.points.length < 2} onClick={finish}><Check size={16} /> Concluir</button>
              </div>
            </section>}

            {contextMenu && <section className="context-menu" role="menu" aria-label="Menu do elemento"
              style={{ left: Math.min(contextMenu.x, window.innerWidth - 220), top: Math.min(contextMenu.y, window.innerHeight - 260) }}>
              <button type="button" role="menuitem" onClick={() => visualizeTarget(contextMenu.selection)}><Eye size={15} /> Visualizar</button>
              <button type="button" role="menuitem" onClick={() => editTarget(contextMenu.selection, 'edit')}><Pencil size={15} /> Editar</button>
              <button type="button" role="menuitem" onClick={() => editTarget(contextMenu.selection, 'move')}><MoveRight size={15} /> Mover</button>
              <button type="button" role="menuitem" className="context-menu-danger" onClick={() => deleteTarget(contextMenu.selection)}><Trash2 size={15} /> Excluir</button>
            </section>}
            {!draft && selection && (
              <section className="selection-view" aria-label="Detalhes do elemento">
                <span className="selection-icon" style={{ color: selectionColor }}><MapPin size={18} /></span>
                <div><h2>{selection.name}</h2><p>{selection.detail}</p>
                  {selection.kind === 'fiber' && inventory?.cables.some(cable => cable.code === selection.name) &&
                    <button type="button" className="inv-secondary" onClick={() => {
                      const cable = inventory.cables.find(item => item.code === selection.name);
                      if (cable) setCableView({ id: cable.id });
                    }}>Abrir diagrama do cabo</button>}
                  {selectedState && <div className="map-zabbix-state"><StateBadge state={selectedState.status} />
                    {selectedState.host_id && <button className="inv-secondary" type="button"
                      onClick={() => openMonitoring(selectedState.host_id)}>Ver telemetria</button>}</div>}
                </div>
                <button className="plain-button" type="button" aria-label="Fechar detalhes" onClick={() => setSelection(null)}><X size={17} /></button>
              </section>
            )}
            {!draft && !selection && inspectedPath && (
              <section className="selection-view path-summary" aria-label="Último traçado">
                <span className="selection-icon">{inspectedPath.kind === 'measure' ? <Ruler size={18} /> : <Route size={18} />}</span>
                <div><h2>{inspectedPath.kind === 'measure' ? 'Distância medida' : 'Rota desenhada'}</h2><p>{distance}</p></div>
                <button className="plain-button" type="button" aria-label="Apagar último traçado" title="Apagar último traçado"
                  onClick={() => setPaths((current) => current.filter(({ id }) => id !== inspectedPath.id))}><Trash2 size={16} /></button>
              </section>
            )}
          </div>
          <footer className="map-footer">
            <span className="base-indicator"><i data-online={baseStatus === 'online'} />{baseStatus === 'online' && base === 'satellite' ? 'Satélite' : baseLabels[baseStatus]}</span>
            <span className="zoom-level" aria-label="Nível de zoom">Zoom {zoom.toFixed(1)}</span>
            <div className="map-key" aria-label="Legenda de enlaces">
              {Boolean(maintenanceMap?.features.length) && <span><i className="key-maintenance" />Janela ativa · estados preservados</span>}
              {visible.fiber && <>
                {cableMapPalette.map(({ fibers, name, color }) => <span key={fibers} aria-label={`${fibers} fibras: ${name.toLowerCase()}`}>
                  <i style={{ borderColor: color }} />{fibers} FO
                </span>)}
                <span title="Outras capacidades ou cabos sem contagem cadastrada"><i />Outros cabos</span>
              </>}
              <span><i className="key-backbone" />Backbone</span>
              {visible.cto && Boolean(pendingCtos?.length) && <span><i className="key-pending-cto" />CTO pendente</span>}
            </div>
          </footer>
        </main>
        {inventoryOpen && <InventoryPanel registration={registration} projectId={projectId} onProject={id => { setProjectId(id); setTrace(null); setSelection(null); }} data={inventory} loading={inventoryLoading} loadError={inventoryError} picking={picker !== null} mapPreviewOnly={geogridPreview !== null}
          trace={trace} onTrace={displayTrace} onCenter={showGeometry} onReload={reloadInventory}
          canUndoImport={!role || role === 'admin'}
          onGeogridMap={collection => { setContextMenu(null); setSelection(null); setEditLocation(false); setDraft(null); setGeogridPreview(collection); }}
          onPick={(request) => {
            setDraft(null);
            setSelection(null);
            setDrawer(false);
            setPicker(request);
            if (request.kind === 'line' && request.points.length >= 2) map.current?.fit({
              type: 'FeatureCollection', features: [{
                type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: request.points },
              }],
            });
          }}
          onOpenCable={id => setCableView({ id })}
          onOpenBox={openBoxSheet}
          onOpenPop={openPop}
          onOpenPort={(port) => { setInventoryOpen(false); setPortDetailId(port.id); }}
          onClose={() => { setInventoryOpen(false); setPicker(null); setRegistration(undefined); }} />}
        {portDetailId && <PortDetail inventory={inventory} portId={portDetailId} onClose={() => setPortDetailId(null)}
          onSaved={() => { void reloadInventory(); }} />}
        {correlationOpen && <CorrelationPanel onLocationsSaved={() => { void reloadInventory(); }} onClose={() => setCorrelationOpen(false)} onLocate={(point) => {
          setCorrelationOpen(false);
          map.current?.locate(point);
        }} />}
        {engineeringOpen && <Suspense fallback={<aside className="inventory-panel"><p role="status">Carregando ferramentas de engenharia…</p></aside>}>
          <EngineeringPanel inventory={inventory} minimized={engineeringMinimized} onClose={closeEngineering} onReload={() => void reloadInventory()}
            onLocate={locateEngineeringPoint} onLocateCable={locateEngineeringCable} onLocateAsset={locateEngineeringAsset}
            onClearMarker={() => setEngineeringMarker(null)}
            onPreview={value => { setSimulationPreview(value); if (value) revealEngineeringMap(); }} />
        </Suspense>}
        {sandboxOpen && <OpticalSandbox inventory={inventory} onClose={() => setSandboxOpen(false)} />}
        {nocOpen && <NocPanel data={nocData} view={nocView} filters={nocFilters} live={noc.state}
          canConfigure={role !== 'operator'} canMuteMaintenance={role === 'admin'} maintenance={activeMaintenance} onFilters={filters => { setFaultPon(null); setNocFilters(filters); }}
          cables={inventory?.cables ?? []} inventory={inventory} onLocateIncident={locateFault}
          onOpenIncident={incident => { setIncidentFocus(incident); setFaultPon(null); setVisible(current => ({ ...current, customer: false }));
            if (!window.matchMedia('(min-width: 1120px)').matches) setNocOpen(false); }}
          onOpenSplice={inventory ? id => { setSpliceFiberId(undefined); setSpliceView('editor'); setSpliceEditorId(id); } : undefined}
          onClose={() => { setSandboxOpen(false); setNocOpen(false); setNocFilters(noFilters); }} />}
        {integrationsOpen && <Suspense fallback={<aside className="inventory-panel"><p role="status">Carregando integrações…</p></aside>}>
          <IntegrationCenter sites={inventory?.sites ?? []} onClose={() => setIntegrationsOpen(false)} onOpen={source => {
            setIntegrationsOpen(false);
            if (source === 'netbox') setNetboxOpen(true);
            else if (source === 'radius') setRadiusOpen(true);
            else openMonitoring(null);
          }} />
        </Suspense>}
        {netboxOpen && <NetBoxPanel onClose={() => setNetboxOpen(false)} canApply={role !== 'viewer'} canReset={!role || role === 'admin'} periodic={netboxPeriodic} onApplied={reloadInventory} />}
        {radiusOpen && <RadiusPanel onClose={() => setRadiusOpen(false)} />}
        {monitoringOpen && <ZabbixPanel key={initialHost ?? 'hosts'} status={monitoring} available={monitoringAvailable}
          inventory={inventory} canConfigure={role !== 'operator'} initialHost={initialHost} onRefresh={reloadMonitoring} onClose={() => setMonitoringOpen(false)} />}
        {popWorkspaceId && inventory && <PopWorkspace data={inventory} siteId={popWorkspaceId} canConfigurePorts={role !== 'operator'} canEditEquipment={role !== 'viewer'}
          onClose={() => setPopWorkspaceId(null)} onReload={reloadInventory} />}
        {spliceBox && inventory && <Suspense fallback={<section className="splice-workspace"><p role="status">Carregando editor de fusões…</p></section>}>
          <SpliceEditor key={`${spliceBox.id}:${spliceFiberId ?? ''}:${spliceReloadKey}`} data={inventory} box={spliceBox} initialFiberId={spliceFiberId} initialView={spliceView}
          onOpenCable={(id, fiberId) => setCableView({ id, fiberId })}
          onTraceFiber={(id, fiberId) => setCableView({ id, fiberId, autoTrace: true })}
          onClose={() => setSpliceEditorId(null)} onReload={reloadInventory} onMap={steps => {
            const features = traceGeometry({ steps });
            setSpliceTrace(features); setSpliceEditorId(null); setNocOpen(false); setInventoryOpen(false);
            map.current?.fit(features);
          }} /></Suspense>}
        {diagramCable && inventory && <Suspense fallback={null}>
          <CableDiagram key={`${diagramCable.id}:${cableView?.fiberId ?? ''}:${Boolean(cableView?.autoTrace)}`} data={inventory} cable={diagramCable}
            initialFiberId={cableView?.fiberId} autoTrace={cableView?.autoTrace}
            onSangria={role !== 'viewer' ? async id => {
              await reloadInventory(); setCableView(null); setSelection(null); setInventoryOpen(false);
              setSpliceFiberId(undefined); setSpliceView('editor'); setSpliceReloadKey(key=>key+1); setSpliceEditorId(id);
            } : undefined}
            onInitialized={role !== 'viewer' ? async () => { await reloadInventory(); setSpliceReloadKey(key => key + 1); } : undefined}
            onEdit={role !== 'viewer' ? mode => openCableEdit(diagramCable, mode) : undefined} onClose={() => setCableView(null)}
            onBox={(id, fiberId) => {
              setCableView(null); setSelection(null); setInventoryOpen(false); setNocOpen(false);
              setSpliceFiberId(fiberId); setSpliceView('editor'); setSpliceEditorId(id);
            }}
            onMap={features => {
              setCableView(null); setSelection(null); setSpliceEditorId(null); setInventoryOpen(false); setNocOpen(false);
              setTrace(null); setSpliceTrace(features); map.current?.fit(features);
            }} />
        </Suspense>}
        {archiveTarget && <ArchiveDialog target={archiveTarget} onClose={() => setArchiveTarget(null)}
          onArchived={() => { void reloadInventory(); setNotice({ text: 'Registro arquivado na lixeira.' }); }} />}
        {trashOpen && <TrashPanel role={role} onClose={() => setTrashOpen(false)}
          onChanged={() => void reloadInventory()} />}
      </div>
    </div>
  );
}
