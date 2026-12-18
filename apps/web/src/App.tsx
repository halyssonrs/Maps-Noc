import { FiberUsagePanel, FiberUsageLegend } from './FiberUsagePanel';
import { fiberUsageRows, fiberUsageFeatures, type FiberUsageFilter } from './fiberUsage';
import { PonColorPanel } from './PonColorPanel';
import { indexPonColors, ponColorView, ponMixedColor, ponUnknownColor } from './ponColors';
import { MapProfilePicker } from './MapProfilePicker';
import { defaultProfile, profileSnapshot, type MapProfile, type ProfileState } from './mapProfiles';
import { readStartDashboardPreference, writeStartDashboardPreference } from './startDashboardModel';
import { SplitWorkspace } from './SplitWorkspace';
import { safeSplitTarget, splitGeometry, splitTargetForSelection } from './splitWorkspaceModel';
import { stableNetworkScope, type NetworkScope } from './mapPerformance';
import { maintenanceFeatures } from './maintenanceLayer';
import { incidentCtoFeatures } from './incidentGeography';
import { currentRuptureEvidence, eligibleRupture, ruptureMapView } from './ruptureVisual';
import { RuptureVisualPanel } from './RuptureVisualPanel';
import { cableMapPalette } from './cableMapColors';
import {
  Activity, Database, Eye, FlaskConical, Gauge, Box, Cable, Check, ChevronRight, CircleDot, ClipboardList, Crosshair, GitFork, House, Layers3, MapPin,
  Map as MapIcon, Menu, Monitor, LayoutDashboard, Columns2, Grid3X3, Minus, MoveRight, Network, Pencil, PlugZap, Plus, Radio, Radar, Route, Ruler, ScrollText, Server, ShieldCheck, SquareTerminal, Trash2, Undo2, Upload, UserRound, Users, UtilityPole, X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type ReactNode } from 'react';
import type { FeatureCollection } from 'geojson';
import { assets, categories, connections, type Coordinate, type NetworkKind, type SearchResult } from './data';
import { formatDistance, maxImportFeatures, readGeodata, routeLength } from './geography';
import { CableRouteTools } from './CableRouteTools';
import { NetworkInspector } from './NetworkInspector';
import { createNetworkIndex, emptyNetworkHistory, searchNetworkInventory, visitTarget, type NetworkTarget } from './networkInspectorModel';
import { MapCanvas, type BaseStatus, type MapActions, type Selection } from './MapCanvas';
import { ArchiveDialog, TrashPanel, type DeletionTarget, type DeletableEntity } from './deletionUi';
import { BaseSwitcher } from './BaseSwitcher';
import { demoEnabled } from './demoMode';
import { initialBase, type BaseId } from './basemap';
import type { ImportLayer, Path } from './mapLayers';
import { SearchBox } from './SearchBox';
import { NavigationShell, type NavigationGroup } from './NavigationShell';
import { ThemeControl } from './ThemeControl';
import { CorrelationPanel } from './CorrelationPanel';
import { RadiusPanel } from './RadiusPanel';
import { NetBoxPanel } from './NetBoxPanel';
import { netboxRequest, type NetBoxPeriodicStatus } from './netbox';
import { NocPanel } from './NocPanel';
import { VideoWall, useVideoWallClock, wallSource } from './VideoWall';
import { backboneTrafficFrame } from './backboneTraffic';
import { OpticalQualityPanel, useOpticalQuality } from './OpticalQualityPanel';
import { qualityColors, qualityLabels, qualityFeatures, type Quality } from './opticalQuality';
import { PreventiveMapPanel } from './PreventiveOptics';
import { IncidentHeatmapPanel } from './IncidentHeatmapPanel';
import { OpticalSandbox } from './OpticalSandbox';
import { noFilters, sliceNoc, useNocStream, type MapState, type RecordedIncident } from './noc';
import { InventoryPanel, type MapRegistration } from './InventoryPanel';
import { PopWorkspace } from './PopWorkspace';
import { indexCableTrace } from './cableTrace';
import { inventoryScopeOptions, scopeInventory, wholeInventory } from './inventoryScope';
import { PortDetail } from './PortDetail';
import { StateBadge, ZabbixPanel } from './ZabbixPanel';
import { zabbixRequest, type Status } from './monitoring';
import type { EditableRecord, MapPick } from './InventoryForm';
import { networkFrom, nearestPole, requestInventory, traceGeometry, type Inventory, type InventoryKind, type CableRecord, type Trace } from './inventory';

const IntegrationCenter = lazy(() => import('./IntegrationCenter'));
const PonMatrix = lazy(() => import('./PonMatrix'));
const StartDashboard = lazy(() => import('./StartDashboard'));
const LogicalTopology = lazy(() => import('./LogicalTopology'));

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

const noWallImports: ImportLayer[] = [];
const noWallPaths: Path[] = [];
const ignoreWallEdit = () => undefined;

export type AdminSection = 'map' | 'audit' | 'users' | 'security';

export function App({ role, adminNavigation }: { role?: 'admin' | 'operator' | 'viewer'; adminNavigation?: {
  section: AdminSection;
  onChange: (section: AdminSection) => void;
  content: ReactNode;
} } = {}) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [desktopLayers, setDesktopLayers] = useState(true);
  const [mobileNavigation, setMobileNavigation] = useState(() => window.matchMedia('(max-width: 700px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 700px)');
    const sync = () => { setMobileNavigation(media.matches); if (!media.matches) setMobileNavOpen(false); };
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  const activeAdmin = role === 'admin' ? adminNavigation : undefined;
  const adminOpen = Boolean(activeAdmin && activeAdmin.section !== 'map');

  const [visible, setVisible] = useState<Record<NetworkKind, boolean>>({
    pop: true, equipment: true, splitter: true, ont: true, fiber: true, backbone: true, pole: true, cto: true, splice: true, customer: false,
  });
  const [clustering, setClustering] = useState(true);
  const [mapProfile, setMapProfile] = useState<MapProfile>('manual');
  const profileStates = useRef<Partial<Record<MapProfile, ProfileState>>>({});
  const [drawer, setDrawer] = useState(false);
  const [imports, setImports] = useState<ImportLayer[]>([]);
  const [geogridPreview, setGeogridPreview] = useState<FeatureCollection | null>(null);
  const [paths, setPaths] = useState<Path[]>([]);
  const [draft, setDraft] = useState<Path | null>(null);
  const [selection, setSelection] = useState<Selection | null>(emptySelection);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [networkHistory, setNetworkHistory] = useState(emptyNetworkHistory);
  const [searchPoint, setSearchPoint] = useState<Coordinate | null>(null);
  const [baseStatus, setBaseStatus] = useState<BaseStatus>('loading');
  const [base, setBase] = useState<BaseId>(() => initialBase());
  const [zoom, setZoom] = useState(13.55);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [importing, setImporting] = useState(false);
  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [trafficEnabled, setTrafficEnabled] = useState(false);
  const [fiberUsageOpen, setFiberUsageOpen] = useState(false);
  const [fiberUsageFilter, setFiberUsageFilter] = useState<FiberUsageFilter>('all');
  const [ponColorsOpen, setPonColorsOpen] = useState(false);
  const [selectedColorPon, setSelectedColorPon] = useState<number | null>(null);
  const inventoryColorOpen = fiberUsageOpen || ponColorsOpen;
  const [opticalQualityOpen, setOpticalQualityOpen] = useState(false);
  const [preventiveOpen, setPreventiveOpen] = useState(false);
  const [preventivePreview, setPreventivePreview] = useState<FeatureCollection | null>(null);
  const [heatmapOpen, setHeatmapOpen] = useState(false);
  const [heatmapPreview, setHeatmapPreview] = useState<FeatureCollection | null>(null);
  const [engineeringOpen, setEngineeringOpen] = useState(false);
  const [engineeringMinimized, setEngineeringMinimized] = useState(false);
  const [engineeringMarker, setEngineeringMarker] = useState<{ point: Coordinate; label: string } | null>(null);
  const [simulationPreview, setSimulationPreview] = useState<{ cableIds: number[]; ctoIds: number[] } | null>(null);
  const [nocOpen, setNocOpen] = useState(false);
  const [wallOpen, setWallOpen] = useState(false);
  const [topologyOpen, setTopologyOpen] = useState(false);
  const [topologySite, setTopologySite] = useState<number | null>(null);
  const [ponMatrixOpen, setPonMatrixOpen] = useState(false);
  const [dashboardStartup, setDashboardStartup] = useState(() => readStartDashboardPreference());
  const [dashboardOpen, setDashboardOpen] = useState(() => role !== 'viewer' && readStartDashboardPreference());
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitTarget, setSplitTarget] = useState<NetworkTarget | null>(null);
  // Reclaim map width when the new side pane opens, while allowing the
  // regular Camadas button to reopen layers. Restore the earlier layout.
  useEffect(() => {
    if (!splitOpen || mobileNavigation) return;
    const previous = desktopLayers;
    setDesktopLayers(false);
    return () => { setDesktopLayers(previous); };
    // Save the layout only at opening; manual changes remain possible.
  }, [splitOpen, mobileNavigation]);
  const [ruptureOpen, setRuptureOpen] = useState(false);
  const [ruptureSelection, setRuptureSelection] = useState<RecordedIncident | null>(null);
  const wallActive = wallOpen && role !== 'viewer';
  const ruptureActive = ruptureOpen && !wallActive && !adminOpen && role !== 'viewer';
  const wallNow = useVideoWallClock(wallActive || ruptureActive);
  const [wallLayout, setWallLayout] = useState<'side' | 'bottom'>('side');
  const [wallCards, setWallCards] = useState(true);
  const configureWall = useCallback((layout: 'side' | 'bottom', cards: boolean) => {
    setWallLayout(layout); setWallCards(cards);
  }, []);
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
  const [popFocus, setPopFocus] = useState<{ rackId?: number; assetId?: number }>({});
  const [spliceEditorId, setSpliceEditorId] = useState<number | null>(null);
  const [spliceReloadKey, setSpliceReloadKey] = useState(0);
  const [spliceView, setSpliceView] = useState<'editor' | 'sheet'>('editor');
  const [spliceFiberId, setSpliceFiberId] = useState<number>();
  const [cableView, setCableView] = useState<{ id: number; fiberId?: number; autoTrace?: boolean } | null>(null);
  const [spliceTrace, setSpliceTrace] = useState<FeatureCollection | null>(null);
  const [tracedDownstream, setTracedDownstream] = useState<{
    features: FeatureCollection; summary: ReturnType<ReturnType<typeof indexCableTrace>['knownDownstream']>;
  } | null>(null);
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
  const loadingInventory = useRef<Promise<Inventory> | null>(null);
  const monitoringRequest = useRef(false);

  useEffect(() => { if (!inventoryOpen) setGeogridPreview(null); }, [inventoryOpen]);

  useEffect(() => {
    if (geogridPreview) map.current?.fit(geogridPreview);
  }, [geogridPreview]);

  const readInventory = useCallback(() => {
    if (loadingInventory.current) return loadingInventory.current;
    setInventoryLoading(true);
    setInventoryError('');
    const load = requestInventory<Inventory>('', { cache: 'no-store', signal: AbortSignal.timeout(7500) })
      .then((data): Inventory => ({
        ...data, equipment_templates: data.equipment_templates ?? [], cable_templates: data.cable_templates ?? [],
      }))
      .then(data => { setInventory(data); return data; })
      .catch(error => {
        setInventoryError('API do inventário indisponível. Inicie o perfil inventory do Docker Compose e tente novamente.');
        throw error;
      })
      .finally(() => { loadingInventory.current = null; setInventoryLoading(false); });
    loadingInventory.current = load;
    return load;
  }, []);

  const reloadInventory = useCallback(async () => {
    try { await readInventory(); } catch { /* The inventory screen shows the read error. */ }
  }, [readInventory]);

  const refreshSavedDiagram = useCallback(async () => {
    // An inventory read already in progress may predate this committed write.
    // Let it finish; then read again and surface any error to the editor.
    if (loadingInventory.current) {
      try { await loadingInventory.current; } catch { /* Still request a fresh snapshot. */ }
    }
    return readInventory();
  }, [readInventory]);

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

  const noc = useNocStream(Boolean(inventory) || nocOpen || wallActive || topologyOpen || ruptureActive || dashboardOpen || ponMatrixOpen);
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
  const scopedInventory = useMemo(() => {
    if (!inventory) return inventory;
    const scoped = scopeInventory(inventory, gisScope);
    // A POP-only backbone view may display only links with documented endpoints
    // in the NOC snapshot, never lines inferred from proximity.
    if (mapProfile === 'backbone' && gisScope.site && !gisScope.olt && !gisScope.pon) {
      const ids = new Set((nocData?.backbone ?? []).filter(link => String(link.site_a) === gisScope.site || String(link.site_z) === gisScope.site).map(link=>link.id));
      return {...scoped, backbone:inventory.backbone.filter(link=>ids.has(link.id))};
    }
    return scoped;
  }, [inventory, gisScope, mapProfile, nocData?.backbone]);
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
  const hideOperationalOnuLocations = inventoryColorOpen || opticalQualityOpen || splitOpen || wallActive || ruptureActive || mapProfile === 'noc' || mapProfile === 'backbone';
  const protectedView = inventoryColorOpen || opticalQualityOpen || mapProfile !== 'manual' || nocOpen || wallActive || ruptureActive || splitOpen;
  const mapShowCustomers = visible.customer && !protectedView;
  const operationalSuspects = mapProfile === 'manual' || mapProfile === 'noc' || mapProfile === 'engineering' || incidentFocus !== null || faultPon !== null;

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
  const ruptureInScope = useCallback((row: RecordedIncident) => {
    if (gisScope.pon && String(row.pon_id) !== gisScope.pon) return false;
    if (gisScope.olt && String(row.olt_id) !== gisScope.olt) return false;
    if (nocFilters.pon && String(row.pon_id) !== nocFilters.pon) return false;
    if (nocFilters.olt && String(row.olt_id) !== nocFilters.olt) return false;
    if (gisScope.site || project || nocFilters.site || nocFilters.city) {
      const siteId = row.site_id ?? inventory?.assets.find(asset => asset.id === row.olt_id)?.site_id ??
        nocData?.olts.find(olt => olt.id === row.olt_id)?.site_id;
      if (gisScope.site && String(siteId) !== gisScope.site) return false;
      if (nocFilters.site && String(siteId) !== nocFilters.site) return false;
      if (project && siteId !== project.site_id) return false;
      if (nocFilters.city) {
        const city = row.city ?? inventory?.sites.find(site => site.id === siteId)?.city ??
          nocData?.sites.find(site => site.id === siteId)?.city;
        if (city?.trim().toLocaleLowerCase('pt-BR') !== nocFilters.city.trim().toLocaleLowerCase('pt-BR')) return false;
      }
    }
    return true;
  }, [gisScope, project, inventory, nocData, nocFilters]);
  const ruptureChoices = useMemo(() => (nocView?.incidents ?? []).filter(row => eligibleRupture(row) && ruptureInScope(row)),
    [nocView, ruptureInScope]);
  // A changed recorte must not retain a selection outside that recorte.
  useEffect(() => {
    if (ruptureActive && ruptureSelection && !ruptureInScope(ruptureSelection)) setRuptureSelection(null);
  }, [ruptureActive, ruptureSelection, ruptureInScope]);
  const zoomScopedAlarms = useMemo(() => {
    const rows = nocView?.scoped ? nocView.alarms : nocData?.alarms;
    if (!rows || (!project && !Object.values(gisScope).some(Boolean))) return nocView?.scoped ? rows : undefined;
    const ids = new Set(inventoryForMap?.assets.map(asset => asset.id));
    return rows.filter(row => row.asset_id != null && ids.has(row.asset_id));
  }, [nocView, nocData, project, gisScope, inventoryForMap]);
  // Retain a selected record during an interrupted stream; replace it with
  // the actual updated or recovered record when received again.
  useEffect(() => {
    if (!ruptureActive || noc.state !== 'live' || nocData?.zabbix.mode !== 'live') return;
    setRuptureSelection(previous => previous
      ? nocData.incidents?.find(row => row.mode === 'live' && row.id === previous.id &&
          row.olt_id === previous.olt_id && row.pon_id === previous.pon_id) ?? previous
      : previous);
  }, [ruptureActive, nocData, noc.state]);
  const ruptureGeometry = useMemo(() => inventoryForMap && ({
    assets: mapScope ? inventoryForMap.assets.filter(row => mapScope.assets.has(row.id)) : inventoryForMap.assets,
    cables: mapScope ? inventoryForMap.cables.filter(row => mapScope.cables.has(row.id)) : inventoryForMap.cables,
  }), [inventoryForMap, mapScope]);
  const ruptureView = useMemo(() => ruptureActive && ruptureSelection
    ? ruptureMapView(ruptureGeometry, ruptureSelection,
      currentRuptureEvidence(ruptureSelection, nocData, noc.state === 'live', wallNow))
    : null, [ruptureActive, ruptureGeometry, ruptureSelection, nocData, noc.state, wallNow]);
  useEffect(() => {
    if (ruptureActive && (picker || draft || editLocation || geogridPreview || archiveTarget || inventoryOpen ||
      popWorkspaceId || spliceEditorId || cableView || portDetailId || trashOpen)) {
      setRuptureOpen(false); setRuptureSelection(null);
    }
  }, [ruptureActive, picker, draft, editLocation, geogridPreview, archiveTarget, inventoryOpen,
      popWorkspaceId, spliceEditorId, cableView, portDetailId, trashOpen]);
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
  const splitHighlight = useMemo<ImportLayer | null>(() => {
    if (!splitOpen || !splitTarget || !inventory || !network) return null;
    const index = createNetworkIndex(inventory);
    if (!safeSplitTarget(index, splitTarget)) return null;
    const geometry = splitGeometry(index, splitTarget);
    if (!geometry) return null;
    // Only highlight a geometry already present in the map's authorized recorte.
    const matches = geometry.data.features.every(feature => feature.geometry.type === 'Point'
      ? network.nodes.some(node => node.geometry.coordinates[0] === (feature.geometry as import('geojson').Point).coordinates[0] &&
          node.geometry.coordinates[1] === (feature.geometry as import('geojson').Point).coordinates[1] && node.properties.kind !== 'customer' && node.properties.kind !== 'ont')
      : splitTarget.kind === 'cable' && network.lines.some(line => line.id === `cable:${splitTarget.id}`));
    if (!matches) return null;
    return {id:'split-workspace-selection', name:'Seleção da tela dividida', visible:true, data:{
      type:'FeatureCollection',features:geometry.data.features.map(feature => ({...feature,properties:{split_selection:true}})),
    }};
  }, [splitOpen, splitTarget, inventory, network]);
  const mapDisplayImports = useMemo(() => splitHighlight ? [...mapImports, splitHighlight] : mapImports, [mapImports, splitHighlight]);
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
  const traffic = useMemo(() => {
    if (!trafficEnabled || !visible.backbone || role === 'viewer') return null;
    const frame = backboneTrafficFrame(nocData, noc.state, trafficGeometry);
    return mapProfile === 'manual' || frame?.mode === 'live' ? frame : null;
  }, [trafficEnabled, visible.backbone, role, nocData, noc.state, trafficGeometry, mapProfile]);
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
  // Both engineering overlays are derived from the complete authorized inventory,
  // then projected into the current GIS/NOC/project scope. No inferred segments.
  const inventoryColorsAllowed = inventoryColorOpen && role !== 'viewer' && Boolean(inventory)
    && !wallActive && !ruptureActive && !picker && !draft && !editLocation && !geogridPreview && !trace && !spliceTrace;
  const engineeringCableIds = useMemo(() => new Set((inventoryForMap?.cables ?? [])
    .filter(row=>!mapScope || mapScope.cables.has(row.id)).map(row=>row.id)), [inventoryForMap,mapScope]);
  const engineeringCtoIds = useMemo(() => new Set((inventoryForMap?.assets ?? [])
    .filter(row=>row.kind==='cto' && (!mapScope || mapScope.assets.has(row.id))).map(row=>row.id)), [inventoryForMap,mapScope]);
  const usageRows = useMemo(() => fiberUsageOpen && inventory ? fiberUsageRows(inventory, engineeringCableIds) : [],
    [fiberUsageOpen, inventory, engineeringCableIds]);
  const usageMap = useMemo(() => inventoryColorsAllowed && fiberUsageOpen && visible.fiber
    ? fiberUsageFeatures(usageRows,fiberUsageFilter) : null,
    [inventoryColorsAllowed,fiberUsageOpen,visible.fiber,usageRows,fiberUsageFilter]);
  const ponColorIndex = useMemo(() => ponColorsOpen && inventory ? indexPonColors(inventory) : null,[ponColorsOpen,inventory]);
  const ponColorData = useMemo(() => ponColorIndex ? ponColorView(ponColorIndex,{
    cableIds:engineeringCableIds,ctoIds:engineeringCtoIds,showCables:visible.fiber,showCtos:visible.cto,selectedPonId:selectedColorPon
  }) : null,[ponColorIndex,engineeringCableIds,engineeringCtoIds,visible.fiber,visible.cto,selectedColorPon]);
  const ponColorMap = inventoryColorsAllowed && ponColorsOpen ? ponColorData?.data ?? null : null;
  const qualityEnabled = opticalQualityOpen && role !== 'viewer' && !wallActive && !ruptureActive && !picker && !draft && !editLocation && !geogridPreview && visible.cto;
  const quality = useOpticalQuality(qualityEnabled);
  const qualityAssetScope = useMemo(() => inventoryForMap?.assets.filter(asset => asset.kind === 'cto' &&
    (!mapScope || mapScope.assets.has(asset.id))) ?? [], [inventoryForMap,mapScope]);
  const qualityMap = useMemo(() => qualityEnabled ? qualityFeatures(qualityAssetScope,quality.report,quality.now) : null,
    [qualityEnabled,qualityAssetScope,quality.report,quality.now]);
  const inventoryResults = useMemo(() => inventoryForMap ? searchNetworkInventory(inventoryForMap, gisScope.pon)
    : demoEnabled && !role ? undefined : [], [inventoryForMap, gisScope.pon, role]);
  const inventoryIndex = useMemo(() => inspectorOpen && inventory ? createNetworkIndex(inventory) : null, [inventory, inspectorOpen]);
  const inspectorTarget = networkHistory.entries[networkHistory.index];
  const inspectorItem = inspectorTarget && inventoryIndex?.item(inspectorTarget);
  const inspectorHost = inspectorTarget?.kind === 'asset' ? operational.get(inspectorTarget.id) : undefined;
  const canInspect = Boolean(!splitOpen && inspectorOpen && inspectorItem && !draft && !picker && !editLocation && !geogridPreview
    && !inventoryOpen && !nocOpen && !netboxOpen && !radiusOpen && !correlationOpen && !monitoringOpen
    && !sandboxOpen && (!engineeringOpen || engineeringMinimized) && !integrationsOpen && !trashOpen
    && !popWorkspaceId && !spliceEditorId && !cableView && !portDetailId && !archiveTarget);
  const tracedFeatures = useMemo(() => spliceTrace ?? (trace ? traceGeometry(trace) : null), [trace, spliceTrace]);
  const traceSummary = spliceTrace && tracedDownstream?.features === spliceTrace ? tracedDownstream.summary : null;
  const traceSeed = spliceTrace?.features.find(feature => feature.properties?.trace_seed)?.properties;
  const traceGaps = useMemo(() => spliceTrace?.features.flatMap(feature => feature.geometry.type === 'Point' && feature.properties?.kind === 'trace-gap'
    ? [{ label: String(feature.properties.label), reason: String(feature.properties.reason), id: Number(feature.properties.port_id),
      point: feature.geometry.coordinates as Coordinate }] : []) ?? [], [spliceTrace]);
  const cableTerminals = useMemo(() => new Set(inventory?.assets.filter(asset => asset.kind === 'cto' || asset.kind === 'splice').map(asset => asset.id)), [inventory?.assets]);
  const spliceBox = inventory?.assets.find(asset => asset.id === spliceEditorId);
  const diagramCable = inventory?.cables.find(cable => cable.id === cableView?.id);
  const showingDemo = demoEnabled && !role && !inventory;
  const wallFeed = wallActive ? wallSource(nocData, noc.state, wallNow, showingDemo) : 'unavailable';
  const wallVisible = useMemo(() => ({ ...visible, customer: false, ont: hideOperationalOnuLocations ? false : visible.ont }), [visible, hideOperationalOnuLocations]);
  const wallStates = useMemo(() => {
    const result = new Map<number, MapState>();
    if (wallFeed === 'live' && nocData) {
      for (const [id, state] of Object.entries(nocData.asset_states)) result.set(Number(id), state);
      for (const cto of nocView?.ctos ?? []) if (cto.down) result.set(cto.id, 'affected');
    }
    return result;
  }, [wallFeed, nocData, nocView?.ctos]);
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

  function inspect(target: NetworkTarget) {
    if (splitOpen) { setSplitTarget(target); setInspectorOpen(false); setSelection(null); return; }
    setNetworkHistory(current => visitTarget(current, target));
    setInspectorOpen(true);
    setSelection(null);
  }

  function inspectorHistory(step: -1 | 1) {
    setNetworkHistory(current => {
      let index = current.index + step;
      while (index >= 0 && index < current.entries.length) {
        if (inventoryIndex?.item(current.entries[index])) return { ...current, index };
        index += step;
      }
      return current;
    });
  }

  function locate(result: SearchResult) {
    if (result.target) {
      setDrawer(false);
      if (picker || draft || editLocation || spliceEditorId || cableView || popWorkspaceId || portDetailId) {
        setNotice({ text: 'Conclua ou feche a ferramenta aberta antes de navegar no inventário.' });
        return;
      }
      setInventoryOpen(false); setNocOpen(false); setMonitoringOpen(false); setRadiusOpen(false);
      setCorrelationOpen(false); setSandboxOpen(false); setNetboxOpen(false); setIntegrationsOpen(false);
      setTrashOpen(false); closeEngineering();
      inspect(result.target);
      return;
    }
    setInspectorOpen(false);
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
    if ((kind === 'customer' && protectedView) || (kind === 'ont' && hideOperationalOnuLocations)) return;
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

  function openPop(siteId: number, focus?: { rackId?: number; assetId?: number }) {
    if (!focus) inspect({ kind: 'site', id: siteId });
    setPopFocus(focus ?? {});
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
    inspect({ kind: 'asset', id });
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
    if (!next || !inventory || geogridPreview) { setInspectorOpen(false); if (splitOpen && !next) setSplitTarget(null); return; }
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
      setInspectorOpen(false);
      setSelection(null);
      setTrace(null);
      setRegistration({ kind, record });
      setEditLocation(false);
      setInventoryOpen(true);
      return;
    }
    if (splitOpen && !picker && !draft && !editLocation) {
      setSplitTarget(splitTargetForSelection(inventory, next)); setSelection(null); setInspectorOpen(false); return;
    }
    if (next.kind === 'cto' || next.kind === 'splice') {
      const box = inventory.assets.find(asset => asset.kind === next.kind && asset.code === next.name);
      if (box) { openBoxSheet(box.id); return; }
    }
    if (next.kind === 'fiber') {
      const cable = inventory.cables.find(record => record.code === next.name);
      if (cable) { inspect({ kind: 'cable', id: cable.id }); setCableView({ id: cable.id }); return; }
    }
    const site = next.kind === 'pop'
      ? inventory.sites.find(({ code }) => code === next.name)
      : next.assetId !== undefined
        ? inventory.sites.find(({ id }) => id === inventory.assets.find((asset) => asset.id === next.assetId)?.site_id)
        : undefined;
    if (next.assetId !== undefined && inventory.assets.some(row => row.id === next.assetId)) {
      inspect({ kind: 'asset', id: next.assetId });
      if (site) openPop(site.id, { assetId: next.assetId,
        rackId: inventory.assets.find(row => row.id === next.assetId)?.mount_id ?? undefined });
    } else if (site) openPop(site.id);
    else setInspectorOpen(false);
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
      inspect({ kind: 'cable', id: target.id }); setCableView({ id: target.id });
    } else {
      if (target?.entity === 'assets') inspect({ kind: 'asset', id: target.id });
      else { setInspectorOpen(false); setSelection(selection); }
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

  const editingWorkspace = Boolean(picker || draft || editLocation || geogridPreview || spliceEditorId || cableView || popWorkspaceId || portDetailId || archiveTarget || inventoryOpen || trashOpen);
  function switchProfile(next: MapProfile) {
    if (mapProfile === next || editingWorkspace) return;
    profileStates.current[mapProfile] = profileSnapshot({ visible, clustering, traffic: trafficEnabled, gis: gisScope, noc: nocFilters, project: projectId });
    const state = profileSnapshot(profileStates.current[next] ?? defaultProfile(next));
    if (state.project && !inventory?.projects?.some(row => row.id === state.project)) state.project = null;
    if (inventory && state.gis.site && !inventory.sites.some(row => String(row.id) === state.gis.site)) state.gis = {...wholeInventory};
    if (inventory && state.gis.olt && !inventoryScopeOptions(inventory,state.gis).olts.some(row => String(row.id) === state.gis.olt)) state.gis = {...state.gis, olt:'',pon:''};
    if (inventory && state.gis.pon && !inventoryScopeOptions(inventory,state.gis).ports.some(row => String(row.id) === state.gis.pon)) state.gis = {...state.gis, pon:''};
    setMapProfile(next);
    setVisible({ ...state.visible, customer: next === 'manual' && state.visible.customer });
    setClustering(state.clustering); setTrafficEnabled(state.traffic); setGisScope(state.gis);
    setNocFilters(state.noc); setProjectId(state.project); setSelection(null); setInspectorOpen(false);
    setTrace(null); setSpliceTrace(null); setIncidentFocus(null); setFaultPon(null); setRuptureSelection(null);
    setSplitTarget(null); setContextMenu(null); setSearchPoint(null);
  }
  function openReadOnlyArea(area: 'dashboard' | 'matrix' | 'split') {
    if (editingWorkspace) {
      setNotice({ text: 'Conclua ou feche a ferramenta aberta antes de mudar a visualização.' }); return;
    }
    const initial = inspectorOpen ? inspectorTarget : null;
    closeMenuAreas(); setDrawer(false); setInspectorOpen(false); setSelection(null); setContextMenu(null);
    if (area === 'dashboard') setDashboardOpen(true);
    else if (area === 'matrix') setPonMatrixOpen(true);
    else { setSplitTarget(initial ?? null); setSplitOpen(true); }
  }
  function openPonOnMap(scope: {siteId:number|null; oltId:number; ponId:number}) {
    if (!inventory) return;
    const port = inventory.ports.find(row => row.id === scope.ponId && row.asset_id === scope.oltId && row.kind === 'pon');
    const olt = inventory.assets.find(row => row.id === scope.oltId && row.kind === 'olt');
    if (!port || !olt) { setPonMatrixOpen(false); setNotice({text:'PON sem cadastro correspondente no inventário.'}); return; }
    closeMenuAreas(); switchProfile('ftth');
    const filters = {site:String(olt.site_id ?? ''), olt:String(olt.id), pon:String(port.id)};
    setGisScope(filters); setNocFilters(noFilters); setProjectId(null);
    setVisible(current => ({...current, pop:true, fiber:true, cto:true, splice:true, customer:false}));
    const scoped = scopeInventory(inventory, filters);
    const projected = networkFrom(scoped, undefined, undefined, false);
    const geometry = [...projected.nodes.filter(node => node.properties.kind === 'cto' || node.properties.kind === 'pop'), ...projected.lines];
    if (geometry.length) map.current?.fit({type:'FeatureCollection',features:geometry});
    if (!scoped.assets.some(row => row.kind === 'cto')) setNotice({text:'Nenhuma CTO vinculada à PON por uma continuidade cadastrada.'});
  }
  function openSplitEditor(target: NetworkTarget, view: 'rack'|'topology'|'optical') {
    if (!inventory) return;
    const index = createNetworkIndex(inventory);
    const asset = target.kind === 'asset' ? index.assets.get(target.id)
      : target.kind === 'port' ? index.assets.get(index.ports.get(target.id)?.asset_id ?? -1) : undefined;
    const site = target.kind === 'site' ? target.id : asset?.site_id ?? null;
    if (view === 'topology') { setTopologySite(site); setTopologyOpen(true); return; }
    if (view === 'optical' && target.kind === 'cable' && index.cables.has(target.id)) { setCableView({id:target.id}); return; }
    if (view === 'optical' && asset && (asset.kind === 'cto' || asset.kind === 'splice')) { openBoxSheet(asset.id); return; }
    if (view === 'rack' && site != null && index.sites.has(site)) {
      openPop(site, asset ? {assetId:asset.id, rackId:asset.kind==='rack'?asset.id:index.assetRack(asset.id)?.id} : {});
    }
  }
  function openLogicalTopology() {
    if (picker || draft || editLocation || spliceEditorId || cableView || popWorkspaceId || portDetailId || archiveTarget || inventoryOpen || trashOpen) {
      setNotice({ text: 'Conclua ou feche a ferramenta aberta antes de abrir a topologia.' });
      return;
    }
    closeMenuAreas();
    setDrawer(false); setContextMenu(null); setInspectorOpen(false);
    setTopologySite(null); setTopologyOpen(true);
  }

  function openRuptureVisual(row: RecordedIncident | null = null) {
    if (row && !eligibleRupture(row)) return;
    if (picker || draft || editLocation || spliceEditorId || cableView || popWorkspaceId || portDetailId || archiveTarget || inventoryOpen || trashOpen) {
      setNotice({ text: 'Conclua ou feche a ferramenta aberta antes de abrir o modo de rompimento.' });
      return;
    }
    closeMenuAreas('noc');
    setNocOpen(false); setDrawer(false); setContextMenu(null); setInspectorOpen(false);
    setIncidentFocus(null); setFaultPon(null); setSelection(null); setRuptureSelection(row); setRuptureOpen(true);
  }

  type WorkspaceArea = 'noc' | 'zabbix' | 'inventory' | 'trash' | 'engineering' | 'sandbox' | 'integrations' | 'netbox' | 'radius' | 'correlation';
  function closeMenuAreas(keep?: WorkspaceArea) {
    setTopologyOpen(false); setRuptureOpen(false); setRuptureSelection(null);
    setPonMatrixOpen(false); setDashboardOpen(false); setSplitOpen(false); setSplitTarget(null);
    if (keep !== 'inventory') { setInventoryOpen(false); setPicker(null); }
    if (keep !== 'zabbix') setMonitoringOpen(false);
    if (keep !== 'noc') { setNocOpen(false); setNocFilters(noFilters); }
    if (keep !== 'radius') setRadiusOpen(false);
    if (keep !== 'correlation') setCorrelationOpen(false);
    if (keep !== 'netbox') setNetboxOpen(false);
    if (keep !== 'integrations') setIntegrationsOpen(false);
    if (keep !== 'sandbox') setSandboxOpen(false);
    if (keep !== 'trash') setTrashOpen(false);
    if (keep !== 'engineering' && engineeringOpen) closeEngineering();
  }

  function openMapArea() {
    if (adminOpen) { activeAdmin?.onChange('map'); return; }
    closeMenuAreas();
  }

  const inMap = (action: () => void, area?: WorkspaceArea) => () => {
    if (adminOpen) activeAdmin?.onChange('map');
    if (area) { closeMenuAreas(area); setDrawer(false); }
    action();
  };
  const navigation: NavigationGroup[] = [
    { id: 'map', label: 'Mapa', entries: [
      { id: 'map', label: adminOpen ? 'Voltar ao mapa' : 'Mapa', compactLabel: 'Mapa', icon: MapIcon, shortcut: '1', mobilePrimary: true,
        onActivate: openMapArea },
      ...(role !== 'viewer' ? [
        { id: 'start-dashboard', label: 'Painel inicial', icon: LayoutDashboard, active: dashboardOpen && !adminOpen,
          onActivate: inMap(() => openReadOnlyArea('dashboard')) },
        { id: 'split-workspace', label: 'Tela dividida', icon: Columns2, active: splitOpen && !adminOpen,
          onActivate: inMap(() => splitOpen ? setSplitOpen(false) : openReadOnlyArea('split')) },
      ] : []),
      { id: 'layers', label: 'Camadas da rede', compactLabel: 'Camadas', icon: Layers3, active: (mobileNavigation ? drawer : desktopLayers) && !adminOpen,
        controls: 'layers-panel', onActivate: inMap(() => {
          if (mobileNavigation) setDrawer(open => !open);
          else setDesktopLayers(open => !open);
        }) },
    ] },
    { id: 'monitoring', label: 'Monitoramento', entries: [
      { id: 'noc', label: 'Painel NOC', compactLabel: 'NOC', icon: Gauge, active: nocOpen && !adminOpen, shortcut: '2', mobilePrimary: true,
        onActivate: inMap(() => {
          if (nocOpen) setNocFilters(noFilters);
          setNocOpen(!nocOpen);
        }, 'noc') },
      { id: 'zabbix', label: 'Zabbix', icon: Activity, active: monitoringOpen && !adminOpen,
        onActivate: inMap(() => monitoringOpen ? setMonitoringOpen(false) : openMonitoring(null), 'zabbix') },
      ...(role !== 'viewer' ? [{
        id: 'pon-matrix', label: 'Painel visual das OLTs', compactLabel: 'OLTs', icon: Grid3X3, active: ponMatrixOpen && !adminOpen,
        onActivate: inMap(() => openReadOnlyArea('matrix')),
      }, {
        id: 'logical-topology', label: 'Topologia interativa', compactLabel: 'Topologia', icon: Network, active: topologyOpen && !adminOpen,
        onActivate: inMap(openLogicalTopology),
      }, {
        id: 'rupture-visual', label: 'Modo rompimento', compactLabel: 'Rompimento', icon: Radar, active: ruptureActive,
        onActivate: inMap(() => openRuptureVisual()),
      }, {
        id: 'videowall', label: 'Videowall', icon: Monitor, active: wallActive,
        onActivate: inMap(() => { setMobileNavOpen(false); setTopologyOpen(false); setRuptureOpen(false); setRuptureSelection(null); setSplitOpen(false); setDashboardOpen(false); setPonMatrixOpen(false); setWallOpen(true); }),
      }] : []),
    ] },
    { id: 'inventory', label: 'Inventário', entries: [
      { id: 'inventory', label: 'Inventário', icon: ClipboardList, active: inventoryOpen && !adminOpen, shortcut: '3', mobilePrimary: true,
        onActivate: inMap(() => {
          setRegistration(undefined); setPicker(null);
          if (!inventoryOpen && !inventory) void reloadInventory();
          setInventoryOpen(!inventoryOpen);
        }, 'inventory') },
      { id: 'trash', label: 'Lixeira do inventário', icon: Trash2, active: trashOpen && !adminOpen,
        onActivate: inMap(() => setTrashOpen(true), 'trash') },
    ] },
    { id: 'engineering', label: 'Engenharia', entries: [
      { id: 'engineering', label: 'Engenharia', icon: Route, active: engineeringOpen && !engineeringMinimized && !adminOpen, shortcut: '4', mobilePrimary: true,
        onActivate: inMap(() => {
          if (engineeringOpen && !engineeringMinimized) { closeEngineering(); return; }
          setPopWorkspaceId(null); setSpliceEditorId(null); setCableView(null); setEditLocation(false); setDraft(null);
          setEngineeringOpen(true); setEngineeringMinimized(false);
        }, 'engineering') },
      { id: 'sandbox', label: 'Sandbox óptico', compactLabel: 'Sandbox', icon: FlaskConical, active: sandboxOpen && !adminOpen, mobilePrimary: true,
        onActivate: inMap(() => setSandboxOpen(!sandboxOpen), 'sandbox') },
    ] },
    { id: 'integrations', label: 'Integrações', entries: [
      ...(role !== 'viewer' ? [{
        id: 'integrations', label: 'Integrações', mobilePrimary: true, icon: PlugZap, active: integrationsOpen && !adminOpen,
        onActivate: inMap(() => {
          if (integrationsOpen) { setIntegrationsOpen(false); return; }
          setPopWorkspaceId(null); setSpliceEditorId(null); setCableView(null); setEditLocation(false); setDraft(null);
          setIntegrationsOpen(true);
        }, 'integrations'),
      }] : []),
      { id: 'netbox', label: 'NetBox', icon: Database, active: netboxOpen && !adminOpen,
        onActivate: inMap(() => setNetboxOpen(!netboxOpen), 'netbox') },
      { id: 'radius', label: 'RADIUS', icon: Radio, active: radiusOpen && !adminOpen,
        onActivate: inMap(() => setRadiusOpen(!radiusOpen), 'radius') },
      { id: 'correlation', label: 'Correlação', icon: GitFork, active: correlationOpen && !adminOpen,
        onActivate: inMap(() => setCorrelationOpen(!correlationOpen), 'correlation') },
    ] },
  ];
  if (activeAdmin) navigation.push({
    id: 'admin', label: 'Administração', entries: [
      { id: 'users', label: 'Usuários', icon: Users, active: activeAdmin.section === 'users', onActivate: () => activeAdmin.onChange('users') },
      { id: 'security', label: 'Segurança', icon: ShieldCheck, active: activeAdmin.section === 'security', onActivate: () => activeAdmin.onChange('security') },
      { id: 'audit', label: 'Auditoria', icon: ScrollText, active: activeAdmin.section === 'audit', onActivate: () => activeAdmin.onChange('audit') },
    ],
  });

  return (
    <div className={wallActive ? "app-shell video-wall-active" : "app-shell"}>
      <header className="topbar maps-header">
        <div className="brand" aria-label="SOUL Maps NOC">
          <div className="brand-mark"><Network size={22} strokeWidth={2.25} /></div>
          <span className="brand-word">SOUL <span>Maps</span></span>
          <span className="brand-tag">NOC</span>
          {!role && <span className="local-security-badge" title="Modo local de desenvolvimento: sem autenticação. Não exponha a interface na rede.">Sem login</span>}
        </div>
        {!adminOpen && <SearchBox onSelect={locate} inventoryResults={inventoryResults} inventoryOnly={Boolean(project || gisScope.site || gisScope.olt || gisScope.pon)} allowDemo={showingDemo} />}
        <div className="header-actions">
          {showingDemo && <div className="environment"><span />Dados fictícios</div>}
          <ThemeControl />
          <button type="button" className="maps-menu-trigger" id="maps-menu-trigger" aria-label="Mostrar menu principal"
            aria-expanded={mobileNavOpen} aria-controls="maps-navigation" onClick={() => setMobileNavOpen(open => !open)}><Menu size={20} /></button>
        </div>
      </header>

      <div className="maps-shell-workspace">
        <NavigationShell groups={navigation} mobileOpen={mobileNavOpen} onDismiss={() => setMobileNavOpen(false)}
          shortcutsEnabled={!wallActive && !topologyOpen && !dashboardOpen && !ponMatrixOpen && !picker && !draft && !archiveTarget && !trashOpen && !cableView && !spliceEditorId && !popWorkspaceId} />
        {adminOpen && <div className="maps-admin-content">{activeAdmin?.content}</div>}
        <div className={splitOpen && !wallActive ? "workspace split-workspace-active" : "workspace"} hidden={adminOpen}>
        <aside id="layers-panel" className={`sidebar ${drawer ? 'sidebar-open' : ''} ${desktopLayers ? '' : 'sidebar-hidden'}`} aria-label="Camadas e importação">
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
                  <input className="switch" type="checkbox" role="switch" checked={visible[id] && !(id === 'customer' && protectedView) && !(id === 'ont' && hideOperationalOnuLocations)} disabled={(id === 'customer' && protectedView) || (id === 'ont' && hideOperationalOnuLocations)} onChange={() => toggle(id)} />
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
              if (!heatmapOpen) { setOpticalQualityOpen(false); setFiberUsageOpen(false); setPonColorsOpen(false); }
              if (heatmapOpen) setHeatmapPreview(null);
              setHeatmapOpen(!heatmapOpen);
            }}>Visualização de falhas</button>
            {heatmapOpen && <IncidentHeatmapPanel onPreview={setHeatmapPreview} />}
            <button type="button" className="inv-secondary" aria-expanded={preventiveOpen}
              onClick={() => { if (!preventiveOpen) { setOpticalQualityOpen(false); setFiberUsageOpen(false); setPonColorsOpen(false); } setPreventiveOpen(value => !value); }}>Prevenção óptica</button>
            {preventiveOpen && <PreventiveMapPanel onPreview={setPreventivePreview} />}
            {Boolean(preventiveLayer?.features.length) && <p className="preventive-map-key">
              ◉ {preventiveLayer!.features.length} CTO(s) com degradação no recorte atual
            </p>}
            <button type="button" className="inv-secondary" aria-expanded={opticalQualityOpen}
              onClick={() => { if (!opticalQualityOpen) { setPreventiveOpen(false); setHeatmapOpen(false); setHeatmapPreview(null); setFiberUsageOpen(false); setPonColorsOpen(false); } setOpticalQualityOpen(value=>!value); }}>Mapa de calor óptico</button>
            {opticalQualityOpen && <OpticalQualityPanel data={qualityMap} status={quality.state} report={quality.report} now={quality.now}
              onLocate={point=>map.current?.locate(point)} />}
            <button type="button" className="inv-secondary" aria-expanded={fiberUsageOpen}
              disabled={!inventory} onClick={() => {
                if (!fiberUsageOpen) { setPonColorsOpen(false); setOpticalQualityOpen(false); setPreventiveOpen(false); setHeatmapOpen(false); setHeatmapPreview(null); }
                setFiberUsageOpen(value=>!value);
              }}>Mapa de utilização das fibras</button>
            {fiberUsageOpen && inventory && <><FiberUsagePanel rows={visible.fiber?usageRows:[]} filter={fiberUsageFilter} onFilter={setFiberUsageFilter}
              onLocate={geometry=>map.current?.fit({type:'FeatureCollection',features:[{type:'Feature',geometry,properties:{}}]})} />
              {!inventoryColorsAllowed && <small>Visualização suspensa durante edição, rastreio ou modo operacional.</small>}</>}
            <button type="button" className="inv-secondary" aria-expanded={ponColorsOpen}
              disabled={!inventory} onClick={() => {
                if (!ponColorsOpen) { setFiberUsageOpen(false); setOpticalQualityOpen(false); setPreventiveOpen(false); setHeatmapOpen(false); setHeatmapPreview(null); }
                setPonColorsOpen(value=>!value);
              }}>Cores por PON</button>
            {ponColorsOpen && ponColorData && <><PonColorPanel view={ponColorData} selectedPonId={selectedColorPon} onSelectPon={setSelectedColorPon} />
              {!inventoryColorsAllowed && <small>Visualização suspensa durante edição, rastreio ou modo operacional.</small>}</>}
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

        <main className={wallActive ? "map-panel video-wall" : "map-panel"} aria-label={wallActive ? "Videowall da rede" : "Mapa da rede"}
          data-layout={wallActive ? wallLayout : undefined} data-cards={wallActive ? wallCards : undefined}>
          {wallActive && <VideoWall snapshot={nocData} source={wallFeed} now={wallNow} localMode={!role} onSettings={configureWall}
            onClose={() => setWallOpen(false)} onFit={() => {
              if (network && network.nodes.length + network.lines.length) map.current?.fit({ type: 'FeatureCollection', features: [...network.nodes, ...network.lines] });
              else map.current?.home();
            }} />}
          <div className="map-header">
            <div className="map-heading">
              <div className="breadcrumbs">Operações <ChevronRight size={13} /> <span>Mapa</span></div>
              <h1>Mapa da rede</h1>
              <p>{showingDemo && <>São Paulo, SP <span>·</span> </>}FTTH / GPON</p>
              {!wallActive && <MapProfilePicker profile={mapProfile} onChange={switchProfile} disabled={editingWorkspace || ruptureActive} />}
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
                  setSearchPoint(null); setSelection(null); setInspectorOpen(false);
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
            <MapCanvas ref={map} base={base} onBaseChange={setBase} visible={protectedView ? wallVisible : visible} clustering={clustering} imports={wallActive || ruptureActive ? noWallImports : mapDisplayImports} paths={wallActive || ruptureActive ? noWallPaths : paths}
              draft={wallActive ? null : picker?.kind === 'line' ? { id: 'cable-draft', kind: 'route', points: picker.points, cableEdit: picker.editing, selected: picker.selected } : draft}
              network={network} networkStatus={wallActive ? wallStates : networkStatus} trace={wallActive || ruptureActive || splitOpen ? null : tracedFeatures}
              zoomAlarms={{snapshot: nocData, stream: noc.state, alarms: zoomScopedAlarms, demoMap: showingDemo}}
              smartZoomControls={!inventoryColorOpen && !wallActive && !ruptureActive && !picker && !draft && !editLocation && !geogridPreview && !tracedFeatures}
              suspects={wallActive ? null : ruptureActive ? ruptureView?.collection ?? null : operationalSuspects ? mapSuspects : null} backboneTraffic={wallActive || ruptureActive ? null : traffic}
              fiberUsage={usageMap} ponColors={ponColorMap} opticalQuality={qualityMap} heatmap={wallActive || ruptureActive ? null : heatmap} preventive={wallActive || ruptureActive ? null : preventiveLayer}
              maintenance={wallActive || ruptureActive ? null : maintenanceMap} terminalPick={!wallActive && picker?.kind === 'terminal' ? cableTerminals : undefined}
              cableAction={!wallActive && picker?.kind === 'line' && picker.editing ? picker.action ?? 'select' : undefined}
              onCableVertex={wallActive ? undefined : (index, point) => setPicker(current => {
                if (current?.kind !== 'line' || !current.editing || index >= current.points.length) return current;
                if (!point) return { ...current, selected: index, action: 'select' };
                return { ...current, selected: index, action: 'select',
                  previous: [...(current.previous ?? []).slice(-24), current.points],
                  points: current.points.map((value, i) => i === index ? point : value) };
              })}
              onPick={!wallActive && picker && picker.kind !== 'terminal' ? pickLocation : null}
              searchPoint={wallActive || ruptureActive ? null : searchPoint} onBaseStatus={setBaseStatus} onZoom={setZoom} onSelect={wallActive ? ignoreWallEdit : handleSelection}
              onVertex={wallActive ? ignoreWallEdit : vertex} onNotice={(text, error) => setNotice({ text, error })}
              onCluster={() => setNotice({ text: 'Grupo de marcadores expandido.' })}
              onContextMenu={wallActive ? undefined : (payload) => { if (!picker && !geogridPreview) setContextMenu(payload); }} />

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
            {usageMap && <FiberUsageLegend filter={fiberUsageFilter} />}
            {ponColorMap && ponColorData && <div className="optical-quality-key" role="region" aria-label="Legenda de cores por PON">
              <strong>Ramais ópticos por PON</strong>
              <div className="optical-quality-legend">{ponColorData.branches.filter(branch=>selectedColorPon===null || branch.id===selectedColorPon).slice(0,4).map(branch=>
                <span key={branch.id}><i style={{background:branch.color}}/>{branch.olt} · {branch.label}</span>)}
                <span><i style={{background:ponMixedColor}}/>Compartilhado</span><span><i style={{background:ponUnknownColor}}/>Não comprovado</span>
              </div>{selectedColorPon===null && ponColorData.branches.length>4 && <small>Mais PONs na legenda lateral.</small>}
            </div>}
            {qualityMap && qualityMap.features.length > 0 && <div className="optical-quality-key" role="region" aria-label="Legenda de qualidade óptica">
              <strong>Qualidade RX · CTOs</strong><div className="optical-quality-legend">{(Object.keys(qualityLabels) as Quality[]).map(q=>
                <span key={q}><i style={{background:qualityColors[q]}}/>{qualityLabels[q]}</span>)}</div>
            </div>}
            {!ruptureActive && heatmap && heatmap.features.length > 0 && <div className="failure-heatmap-key" role="region" aria-label="Legenda do mapa de calor">
              <strong>{heatmap.features.some(feature => feature.properties?.mode === "demo") ? "DEMONSTRAÇÃO · " : ""}Incidentes com CTOs afetadas · {heatmap.features.length} CTO(s) no recorte</strong>
              <div className="failure-heatmap-gradient" aria-hidden="true" /><small>Menor → maior concentração · localização atual das CTOs</small>
              <button type="button" className="plain-button" aria-label="Ocultar mapa de calor" onClick={() => { setHeatmapOpen(false); setHeatmapPreview(null); }}><X size={15} /></button>
            </div>}
            {!ruptureActive && engineeringMarker && engineeringOpen && <div className="engineering-marker-key" role="region" aria-label="Ponto de engenharia no mapa">
              <strong>{engineeringMarker.label}</strong>
              <button type="button" className="plain-button" aria-label="Limpar ponto de engenharia" onClick={() => setEngineeringMarker(null)}><X size={16} /></button>
            </div>}
            {!ruptureActive && engineeringLayer && engineeringLayer.data.features.length > 0 && <div className="engineering-map-key" role="region" aria-label="Simulação no mapa">
              <strong>SIMULAÇÃO · {engineeringLayer.data.features.length} elementos</strong><span>Sem alteração da rede real</span>
              <button type="button" className="plain-button" aria-label="Limpar simulação no mapa" onClick={() => setSimulationPreview(null)}><X size={16} /></button>
            </div>}
            {!ruptureActive && operationalSuspects && Boolean(mapSuspects?.features.length) && <div className="suspect-map-key" role="region" aria-label="Trechos de incidente no mapa">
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
            {!ruptureActive && !splitOpen && tracedFeatures?.features.length ? <section className="trace-map-badge" aria-label="Resultado do rastreio no mapa">
              <div className="trace-map-heading">
                <span><i /> {traceSeed ? `${traceSeed.cable}${traceSeed.strand != null ? ` · FO ${traceSeed.strand}` : ''}` : 'Caminho óptico'}</span>
                <button type="button" className="plain-button" onClick={() => { setTrace(null); setSpliceTrace(null); }} aria-label="Limpar caminho óptico"><X size={14} /></button>
              </div>
              {traceSeed && <small>{String(traceSeed.trace_scope)} · caminho cadastrado</small>}
              {traceSummary && <details className="trace-gap-list">
                <summary>{traceSummary.ctos.length} CTO(s) e {traceSummary.customers.length} cliente(s) conhecidos a jusante</summary>
                <ul aria-label="CTOs a jusante">{traceSummary.ctos.map(cto => <li key={cto.id}>
                  {cto.geometry ? <button className="plain-button" type="button" onClick={() => map.current?.locate(cto.geometry!.coordinates)}>{cto.code}</button> : cto.code}
                </li>)}</ul>
                <ul aria-label="Clientes a jusante">{traceSummary.customers.map(customer => <li key={customer.id}>{customer.name || customer.code}</li>)}</ul>
              </details>}
              {traceGaps.length > 0 && <details className="trace-gap-list">
                <summary>{traceGaps.length} {traceGaps.length === 1 ? 'lacuna no cadastro' : 'lacunas no cadastro'}</summary>
                <ul>{traceGaps.map(gap => <li key={gap.id}>
                  <button type="button" className="plain-button" aria-label={`Localizar ${gap.label}`} onClick={() => map.current?.locate(gap.point)}>
                    {gap.label}
                  </button><small>{gap.reason}</small>
                </li>)}</ul>
              </details>}
            </section> : null}

            {ruptureActive && <RuptureVisualPanel incident={ruptureSelection} view={ruptureView} choices={ruptureChoices}
              onSelect={setRuptureSelection} onClose={() => { setRuptureOpen(false); setRuptureSelection(null); }}
              onFit={occupied => { if (ruptureView?.collection.features.length) map.current?.fit(ruptureView.collection, occupied); }} />}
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
            {canInspect && inventoryIndex && inspectorTarget && inspectorItem &&
              <NetworkInspector index={inventoryIndex} target={inspectorTarget} history={networkHistory}
                onVisit={inspect} onHistory={inspectorHistory} onClose={() => setInspectorOpen(false)}
                onLocate={('point' in inspectorItem && inspectorItem.point) || ('geometry' in inspectorItem && inspectorItem.geometry)
                  ? () => {
                    if ('point' in inspectorItem && inspectorItem.point) {
                      setSearchPoint(inspectorItem.point); map.current?.locate(inspectorItem.point);
                    } else if ('geometry' in inspectorItem && inspectorItem.geometry) {
                      setSearchPoint(null);
                      map.current?.fit({ type: 'FeatureCollection', features: [
                        { type: 'Feature', properties: {}, geometry: inspectorItem.geometry },
                      ] });
                    }
                  } : undefined}>
                {inspectorTarget.kind === 'site' && <button className="inv-secondary" type="button"
                  onClick={() => openPop(inspectorTarget.id, {})}>Abrir ambiente do POP</button>}
                {inspectorTarget.kind === 'asset' && (() => {
                  const asset = inventoryIndex.assets.get(inspectorTarget.id);
                  if (asset?.kind === 'cto' || asset?.kind === 'splice') return <button className="inv-secondary" type="button"
                    onClick={() => openBoxSheet(asset.id)}>Abrir ficha óptica</button>;
                  const siteId = asset?.site_id;
                  if (asset && siteId != null && inventoryIndex.sites.has(siteId)) return <button className="inv-secondary" type="button"
                    onClick={() => openPop(siteId, { assetId: asset.id, rackId: asset.kind === 'rack'
                      ? asset.id : inventoryIndex.assetRack(asset.id)?.id })}>
                    {asset.kind === 'rack' ? 'Abrir visão do rack' : 'Abrir equipamento no POP'}</button>;
                  return null;
                })()}
                {inspectorTarget.kind === 'port' && role !== 'viewer' && role !== 'operator' &&
                  inventoryIndex.ports.get(inspectorTarget.id)?.kind !== 'ethernet' &&
                  <button className="inv-secondary" type="button" onClick={() => setPortDetailId(inspectorTarget.id)}>Abrir ficha da porta</button>}
                {inspectorTarget.kind === 'cable' && <button className="inv-secondary" type="button"
                  onClick={() => setCableView({ id: inspectorTarget.id })}>Abrir diagrama do cabo</button>}
                {inspectorHost && <div className="map-zabbix-state"><StateBadge state={inspectorHost.status} />
                  {inspectorHost.host_id && <button className="inv-secondary" type="button"
                    onClick={() => openMonitoring(inspectorHost.host_id)}>Ver telemetria</button>}</div>}
              </NetworkInspector>}
            {!canInspect && !draft && selection && (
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
            {!canInspect && !draft && !selection && inspectedPath && (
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
              {usageMap && <span>Utilização documentada · cores temporárias</span>}
              {ponColorMap && <span>Ramais por PON · cores temporárias</span>}
              {visible.fiber && !usageMap && !ponColorMap && <>
                {cableMapPalette.map(({ fibers, name, color }) => <span key={fibers} aria-label={`${fibers} fibras: ${name.toLowerCase()}`}>
                  <i style={{ borderColor: color }} />{fibers} FO
                </span>)}
                <span title="Outras capacidades ou cabos sem contagem cadastrada"><i />Outros cabos</span>
              </>}
              {visible.backbone && <span><i className="key-backbone" />Backbone</span>}
              {visible.cto && Boolean(pendingCtos?.length) && <span><i className="key-pending-cto" />CTO pendente</span>}
            </div>
          </footer>
        </main>
        {splitOpen && !wallActive && !adminOpen && <SplitWorkspace inventory={inventory} target={splitTarget}
          onTarget={setSplitTarget} onLocate={geometry => map.current?.fit(geometry)} onOpen={openSplitEditor}
          onClose={() => {setSplitOpen(false);setSplitTarget(null);}} />}
        {dashboardOpen && !adminOpen && !wallActive && role !== 'viewer' && <Suspense fallback={<aside className="inventory-panel"><p role="status">Carregando visão geral…</p></aside>}>
          <StartDashboard inventory={inventory} snapshot={nocData} stream={noc.state} demoMap={showingDemo}
            openAtStartup={dashboardStartup} onStartupChange={enabled => {setDashboardStartup(enabled);writeStartDashboardPreference(enabled);}}
            onClose={() => setDashboardOpen(false)} onInspect={target => {setDashboardOpen(false);inspect(target);}}
            onOpenNoc={() => {closeMenuAreas('noc');setNocOpen(true);}} />
        </Suspense>}
        {ponMatrixOpen && !adminOpen && !wallActive && role !== 'viewer' && <Suspense fallback={<aside className="inventory-panel"><p role="status">Carregando OLTs…</p></aside>}>
          <PonMatrix inventory={inventory} snapshot={nocData} stream={noc.state} monitoring={monitoringAvailable ? monitoring : null}
            onClose={() => setPonMatrixOpen(false)} onOpenPon={openPonOnMap} />
        </Suspense>}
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
        {topologyOpen && !adminOpen && !wallActive && <Suspense fallback={<aside className="inventory-panel"><p role="status">Carregando topologia…</p></aside>}>
          <LogicalTopology initialSite={topologySite} inventory={inventory} snapshot={nocData} stream={noc.state} onClose={() => setTopologyOpen(false)}
            onInspect={target => { setTopologyOpen(false); inspect(target); }} />
        </Suspense>}
        {nocOpen && <NocPanel data={nocData} view={nocView} filters={nocFilters} live={noc.state}
          canConfigure={role !== 'operator'} canMuteMaintenance={role === 'admin'} maintenance={activeMaintenance} onFilters={filters => { setFaultPon(null); setNocFilters(filters); }}
          cables={inventory?.cables ?? []} inventory={inventory} onLocateIncident={locateFault}
          onVisualizeRupture={openRuptureVisual}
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
        {popWorkspaceId && inventory && <PopWorkspace key={popWorkspaceId} data={inventory} siteId={popWorkspaceId}
          initialRackId={popFocus.rackId} initialAssetId={popFocus.assetId} explore={inspectorOpen} canConfigurePorts={role !== 'operator' && role !== 'viewer'} canEditEquipment={role !== 'viewer'}
          onDioFusions={role !== 'viewer' ? id => { setSpliceFiberId(undefined); setSpliceView('editor'); setSpliceEditorId(id); } : undefined}
          onTracePort={portId => {
            const index = indexCableTrace(inventory);
            const port = index.ports.get(portId);
            const route = index.fromPort(portId, port?.direction === 'in' ? 'both' : 'downstream');
            if (!route?.map.features.length) {
              setNotice({ text: 'A porta não tem um trecho ou ponto documentado para exibir no mapa.' });
              return;
            }
            setTrace(null); setSpliceTrace(route.map); setTracedDownstream({ features: route.map, summary: route.downstream });
            setPopWorkspaceId(null); setInspectorOpen(false); setInventoryOpen(false); setNocOpen(false);
            map.current?.fit(route.map);
          }}
          onTraceFiber={(id, fiberId) => { setPopWorkspaceId(null); setCableView({ id, fiberId, autoTrace: true }); }}
          onClose={() => setPopWorkspaceId(null)} onReload={reloadInventory} />}
        {spliceBox && inventory && <Suspense fallback={<section className="splice-workspace"><p role="status">Carregando editor de fusões…</p></section>}>
          <SpliceEditor key={`${spliceBox.id}:${spliceFiberId ?? ''}:${spliceReloadKey}`} data={inventory} box={spliceBox} initialFiberId={spliceFiberId} initialView={spliceView}
          onOpenCable={(id, fiberId) => { inspect({ kind: 'cable', id }); setCableView({ id, fiberId }); }}
          onTraceFiber={(id, fiberId) => setCableView({ id, fiberId, autoTrace: true })}
          onClose={() => setSpliceEditorId(null)} onReload={reloadInventory} onRefreshSaved={refreshSavedDiagram} onMap={steps => {
            const features = traceGeometry({ steps });
            setSpliceTrace(features); setSpliceEditorId(null); setNocOpen(false); setInventoryOpen(false); setInspectorOpen(false);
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
              inspect({ kind: 'asset', id });
              setCableView(null); setSelection(null); setInventoryOpen(false); setNocOpen(false);
              setSpliceFiberId(fiberId); setSpliceView('editor'); setSpliceEditorId(id);
            }}
            onMap={(features, downstream) => {
              setTracedDownstream(downstream ? { features, summary: downstream } : null);
              setInspectorOpen(false);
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
    </div>
  );
}
