import type { FeatureCollection } from 'geojson';
import {
  AttributionControl, Map as LibreMap, ScaleControl, type GeoJSONSource, type MapMouseEvent, type StyleSpecification,
} from 'maplibre-gl';
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { BASE_STYLES, baseUrlFor, satelliteStyle, satelliteSourceId, schematicStyle, styleAttribution, type BaseId, type BaseStyleId } from './basemap';
import { demoEnabled } from './demoMode';
import { createBackboneTrafficAnimator, type BackboneTrafficFrame, type BackboneTrafficStatus } from './backboneTraffic';
import './backboneTraffic.css';
import { playRupturePulse } from './ruptureLayers';
import { installHeatmap, syncHeatmap } from './heatmapLayer';
import { installMaintenance, syncMaintenance } from './maintenanceLayer';
import { installFiberUsage, syncFiberUsage } from './fiberUsageLayer';
import { installPonColors, syncPonColors } from './ponColorLayer';
import type { PonColorCollection } from './ponColors';
import { installOpticalQuality, syncOpticalQuality } from './opticalQualityLayer';
import { installPreventive, syncPreventive } from './preventiveLayer';
import { assets, center, type Coordinate, type NetworkInfo } from './data';
import { geographicBounds } from './geography';
import { containsViewport, denseMapThreshold, detailedMapZoom, paddedViewport, type Viewport } from './mapPerformance';
import {
  clusterLayer, clusterSource, installLayers, selectableLayers, syncImports, syncNetwork, syncPaths, syncSearch, syncTrace, syncSuspects, type MapLayers,
} from './mapLayers';

import { installZoomAlarmLayer, syncZoomAlarmLayer } from './smartMapAlarmLayer';
import { zoomAlarmCount, zoomBand, type ZoomAlarmCount, type ZoomAlarmInput, type ZoomBand } from './smartMapZoom';
import './smartMapZoom.css';

// Only dim base cable styling while an explicit inventory overlay is active.
function dimBaseCables(map: LibreMap, active: boolean) {
  if (map.getLayer('noc-connection')) map.setPaintProperty('noc-connection','line-opacity',
    active ? ['match',['get','kind'],'fiber',.22,1] : 1);
  if (map.getLayer('noc-link-aura')) map.setPaintProperty('noc-link-aura','line-opacity',
    active ? ['match',['get','kind'],'fiber',.025,.14] : .14);
}
const zoomPreference = 'soul.maps.smartZoom.v1';
const zoomLabels = { overview: 'Panorama', network: 'Rede externa', detail: 'Detalhe' };
const alarmLabels = { demo: 'Demonstração · alarmes simulados não contabilizados', stale: 'Alarmes · leituras vencidas',
  waiting: 'Alarmes · aguardando telemetria', unavailable: 'Alarmes · telemetria indisponível' };

export type BaseStatus = 'loading' | 'online' | 'offline' | 'unavailable';
export interface Selection {
  name: string;
  detail: string;
  kind?: NetworkInfo['kind'];
  assetId?: number;
}

export interface MapActions {
  zoom: (direction: 1 | -1) => void;
  home: () => void;
  locate: (location: Coordinate) => void;
  fit: (collection: FeatureCollection, occupied?: { right?: number; bottom?: number }) => void;
}

interface MapCanvasProps extends MapLayers {
  ref: Ref<MapActions>;
  backboneTraffic?: BackboneTrafficFrame | null;
  smartZoomControls?: boolean;
  zoomAlarms?: ZoomAlarmInput;

  heatmap?: FeatureCollection | null;
  preventive?: FeatureCollection | null;
  opticalQuality?: FeatureCollection | null;
  fiberUsage?: FeatureCollection | null;
  ponColors?: PonColorCollection | null;
  maintenance?: FeatureCollection | null;
  base: BaseId;
  onBaseChange: (base: BaseId) => void;
  onNotice: (text: string, error?: boolean) => void;
  onBaseStatus: (status: BaseStatus) => void;
  onZoom: (zoom: number) => void;
  onSelect: (selection: Selection | null) => void;
  onContextMenu?: (payload: { x: number; y: number; selection: Selection }) => void;
  onVertex: (point: Coordinate) => void;
  onPick: ((point: Coordinate, insertAfter?: number) => void) | null;
  terminalPick?: ReadonlySet<number>;
  cableAction?: 'select' | 'insert' | 'move';
  onCableVertex?: (index: number, point?: Coordinate) => void;
  onCluster: () => void;
}

const initialCenter: Coordinate = demoEnabled ? center : [-53, -14];

function initialZoom(): number {
  if (!demoEnabled) return 4;
  return window.matchMedia('(max-width: 700px)').matches ? 12.75 : 13.55;
}

export function MapCanvas({ ref, base, ...props }: MapCanvasProps) {
  const target = useRef<HTMLDivElement>(null);
  const instance = useRef<LibreMap | null>(null);
  const zoomTarget = useRef<number | null>(null);
  const renderedViewport = useRef<Viewport | null>(null);
  const lastBand = useRef<ZoomBand>('manual');
  const [smartEnabled, setSmartEnabled] = useState(() => {
    try { return localStorage.getItem(zoomPreference) === 'on'; } catch { return false; }
  });
  const [band, setBand] = useState<ZoomBand>('manual');
  const useSmart = props.smartZoomControls !== false && smartEnabled &&
    !props.draft && !props.onPick && !props.terminalPick && !props.trace;
  const useSmartRef = useRef(useSmart);
  useSmartRef.current = useSmart;
  const overviewAlarmActive = useSmart && band === 'overview';
  const [clock, setClock] = useState(0);
  useEffect(() => {
    if (!overviewAlarmActive || !props.zoomAlarms?.snapshot) return;
    // No stream frame is required to expire badges on time.
    const tick = () => setClock(Date.now() / 1000);
    const now = Date.now() / 1000;
    const { generated_at, zabbix } = props.zoomAlarms.snapshot;
    const until = Math.min(generated_at + 30, (zabbix?.last_success ?? 0) + 180);
    const timer = Number.isFinite(until) && until > now ? window.setTimeout(tick, (until - now) * 1000 + 20) : undefined;
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', tick); };
  }, [overviewAlarmActive, props.zoomAlarms?.snapshot]);
  const alarmInput = props.zoomAlarms;
  const summary = useMemo<ZoomAlarmCount | null>(() => overviewAlarmActive ? zoomAlarmCount(
    alarmInput, Math.max(clock, Date.now() / 1000), props.network?.nodes ?? assets, props.visible.pop,
  ) : null, [overviewAlarmActive, alarmInput?.snapshot, alarmInput?.stream, alarmInput?.alarms, alarmInput?.demoMap,
    clock, props.network?.nodes, props.visible.pop]);
  const summaryRef = useRef(summary);
  summaryRef.current = summary;

  function syncViewport(map: LibreMap, state: MapLayers, onlyMoved = false) {
    const last = renderedViewport.current;
    const nextBand = zoomBand(map.getZoom(), useSmartRef.current, false);
    const bandChanged = lastBand.current !== nextBand;
    if (bandChanged) {
      lastBand.current = nextBand;
      setBand(nextBand);
    }
    let next = last;
    if ((state.network?.nodes.length ?? 0) < denseMapThreshold || map.getZoom() < detailedMapZoom) {
      next = null;
    } else {
      const bounds = map.getBounds();
      const viewport = { west: bounds.getWest(), east: bounds.getEast(), south: bounds.getSouth(), north: bounds.getNorth() };
      if (!last || !containsViewport(last, viewport)) next = paddedViewport(viewport);
    }
    if (!onlyMoved || next !== last || bandChanged) {
      renderedViewport.current = next;
      syncNetwork(map, state.visible, state.network, next, state.networkStatus, nextBand);
    }
  }
  const baseRef = useRef(base);
  baseRef.current = base;
  const currentBaseRef = useRef<BaseId | null>(null);
  const statusRef = useRef<BaseStatus>('loading');
  const applyBaseRef = useRef<(next: BaseId) => Promise<void>>(async () => {});
  const latest = useRef(props);
  latest.current = props;
  const [unavailable, setUnavailable] = useState(false);
  const [ready, setReady] = useState(false);
  const animator = useRef<ReturnType<typeof createBackboneTrafficAnimator> | null>(null);
  const stopRupturePulse = useRef<(() => void) | null>(null);
  const [trafficStatus, setTrafficStatus] = useState<BackboneTrafficStatus>(null);

  useImperativeHandle(ref, () => ({
    zoom: (direction) => {
      const map = instance.current;
      if (!map) return;
      const requested = (zoomTarget.current ?? map.getZoom()) + direction;
      const zoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), requested));
      if (zoom === (zoomTarget.current ?? map.getZoom())) return;
      map.easeTo({ zoom, duration: 230 });
      zoomTarget.current = zoom;
    },
    home: () => instance.current?.easeTo({ center: initialCenter, zoom: initialZoom(), bearing: 0, pitch: 0, duration: 400 }),
    locate: (location) => instance.current?.easeTo({ center: location, zoom: 16.8, duration: 420 }),
    fit: (collection, occupied) => {
      const map = instance.current;
      if (!map) return;
      const { clientWidth, clientHeight } = map.getContainer();
      const right = Math.max(0, Math.min(occupied?.right ?? 0, clientWidth * .65));
      const bottom = Math.max(0, Math.min(occupied?.bottom ?? 0, clientHeight * .65));
      const margin = Math.min(56, Math.floor(Math.min(clientWidth - right, clientHeight - bottom) / 4));
      const padding = { left: margin, top: margin, right: margin + right, bottom: margin + bottom };
      map.fitBounds(geographicBounds(collection), { padding, maxZoom: 16, duration: 420 });
    },
  }), []);

  useEffect(() => {
    if (!target.current) return;
    let map: LibreMap;
    try {
      map = new LibreMap({
        container: target.current,
        style: schematicStyle(),
        center: initialCenter,
        zoom: initialZoom(),
        maxZoom: 21,
        minZoom: 2,
        attributionControl: false,
        renderWorldCopies: false,
        dragRotate: false,
        pitchWithRotate: false,
      });
    } catch {
      setUnavailable(true);
      statusRef.current = 'unavailable';
      latest.current.onBaseStatus('unavailable');
      return;
    }

    instance.current = map;
    animator.current = createBackboneTrafficAnimator(map, setTrafficStatus);
    map.touchZoomRotate.disableRotation();
    map.addControl(new AttributionControl({ compact: false }), 'bottom-right');
    map.addControl(new ScaleControl({ unit: 'metric', maxWidth: 95 }), 'bottom-left');
    map.getCanvas().setAttribute('aria-label', 'Mapa interativo da rede FTTH');
    latest.current.onZoom(map.getZoom());
    if (import.meta.env.DEV) {
      (window as unknown as { __soulMap?: LibreMap }).__soulMap = map;
    }

    let external = false;
    let externalTiles = false;
    let stopped = false;
    let tileDeadline: number | undefined;
    let epoch = 0;
    const cache = new Map<BaseId, StyleSpecification>();
    const styleAbort = new AbortController();

    function setStatus(status: BaseStatus) {
      statusRef.current = status;
      latest.current.onBaseStatus(status);
    }

    function showSchematic() {
      external = false;
      window.clearTimeout(tileDeadline);
      const fallbackBase = currentBaseRef.current;
      currentBaseRef.current = null;
      map.setStyle(schematicStyle(), { diff: false });
      setStatus('offline');
      if (fallbackBase) latest.current.onBaseChange('schematic');
    }

    map.on('style.load', () => {
      const state = latest.current;
      installLayers(map, state.clustering);
      installZoomAlarmLayer(map);
      syncZoomAlarmLayer(map, summaryRef.current);
      installHeatmap(map);
      syncHeatmap(map, state.heatmap);
      installFiberUsage(map);
      syncFiberUsage(map,state.fiberUsage);
      installPonColors(map);
      syncPonColors(map,state.ponColors);
      dimBaseCables(map,Boolean(state.fiberUsage || state.ponColors));
      installOpticalQuality(map);
      syncOpticalQuality(map,state.opticalQuality);
      installPreventive(map);
      syncPreventive(map, state.preventive);
      installMaintenance(map);
      syncMaintenance(map, state.maintenance);
      syncViewport(map, state);
      syncImports(map, state.imports);
      syncPaths(map, state.paths, state.draft);
      syncSearch(map, state.searchPoint);
      syncTrace(map, state.trace);
      syncSuspects(map, state.suspects);
      stopRupturePulse.current?.();
      stopRupturePulse.current = playRupturePulse(map, state.suspects);
      animator.current?.update(state.visible.backbone ? state.backboneTraffic ?? null : null);
      setReady(true);
    });

    map.on('sourcedata', (event) => {
      if (external && (event.source?.type === 'vector' ||
          (currentBaseRef.current === 'satellite' && event.sourceId === satelliteSourceId && event.source?.type === 'raster')) && event.tile && !externalTiles) {
        externalTiles = true;
        window.clearTimeout(tileDeadline);
        setStatus('online');
      }
    });

    map.on('error', (event) => {
      if (external && !externalTiles) {
        showSchematic();
      } else if (map.getSource(clusterSource) && event.error) {
        console.warn('MapLibre:', event.error.message);
      }
    });

    map.on('movestart', () => setReady(false));
    map.on('moveend', () => syncViewport(map, latest.current, true));
    map.on('idle', () => setReady(true));
    map.on('zoomend', () => {
      zoomTarget.current = null;
      latest.current.onZoom(map.getZoom());
    });
    const draftVertexLayer = 'noc-cable-vertices';
    function vertexAt(event: MapMouseEvent): number | undefined {
      if (!map.getLayer(draftVertexLayer)) return;
      const vertex = map.queryRenderedFeatures(event.point, { layers: [draftVertexLayer] })[0]?.properties?.cable_vertex;
      if (typeof vertex === 'number') return vertex;
    }
    function closestSegment(event: MapMouseEvent, points: Coordinate[]): number | undefined {
      let best: number | undefined;
      let limit = 45 * 45;
      for (let i = 0; i < points.length - 1; i++) {
        const a = map.project(points[i]), z = map.project(points[i + 1]);
        const dx = z.x - a.x, dy = z.y - a.y;
        const t = Math.max(0, Math.min(1, ((event.point.x - a.x) * dx + (event.point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        const d2 = (event.point.x - a.x - t * dx) ** 2 + (event.point.y - a.y - t * dy) ** 2;
        if (d2 < limit) { limit = d2; best = i; }
      }
      return best;
    }
    let grab: { index: number; x: number; y: number; point?: Coordinate } | undefined;
    let suppressClick = false;
    map.on('mousedown', event => {
      if (latest.current.cableAction !== 'select' || event.originalEvent.button !== 0) return;
      const index = vertexAt(event);
      if (index === undefined) return;
      event.preventDefault();
      grab = { index, x: event.point.x, y: event.point.y };
    });
    map.on('mousemove', (event) => {
      const state = latest.current;
      if (grab && state.draft?.cableEdit) {
        if (grab.point || Math.hypot(event.point.x - grab.x, event.point.y - grab.y) > 3) {
          const { lng, lat } = event.lngLat.wrap();
          grab.point = [lng, lat];
          syncPaths(map, state.paths, { ...state.draft, selected: grab.index,
            points: state.draft.points.map((point, index) => index === grab?.index ? [lng, lat] : point) });
          map.getCanvas().style.cursor = 'grabbing';
        }
        return;
      }
      const layers = [clusterLayer, ...selectableLayers].filter((id) => map.getLayer(id));
      const hit = layers.length > 0 && map.queryRenderedFeatures(event.point, { layers }).length > 0;
      map.getCanvas().style.cursor = state.cableAction === 'select' && vertexAt(event) !== undefined ? 'grab'
        : state.draft || state.onPick || state.terminalPick ? 'crosshair' : hit ? 'pointer' : '';
    });
    function releaseGrab() {
      if (!grab) return;
      if (grab.point) {
        latest.current.onCableVertex?.(grab.index, grab.point);
        suppressClick = true;
        window.setTimeout(() => { suppressClick = false; }, 0);
      }
      grab = undefined;
    }
    map.on('mouseup', releaseGrab);
    window.addEventListener('mouseup', releaseGrab);

    async function onMapClick(event: MapMouseEvent) {
      if (suppressClick) { suppressClick = false; return; }
      const state = latest.current;
      if (state.cableAction && state.draft?.cableEdit) {
        const { lng, lat } = event.lngLat.wrap();
        if (state.cableAction === 'select') {
          const index = vertexAt(event);
          if (index !== undefined) state.onCableVertex?.(index);
        } else if (state.cableAction === 'move') state.onPick?.([lng, lat]);
        else {
          const index = closestSegment(event, state.draft.points);
          if (index === undefined) state.onNotice('Clique mais perto do trecho onde deseja inserir o vértice.', true);
          else state.onPick?.([lng, lat], index);
        }
        return;
      }
      if (state.draft || state.onPick) {
        const { lng, lat } = event.lngLat.wrap();
        (state.onPick ?? state.onVertex)([lng, lat]);
        return;
      }
      const layers = selectableLayers.filter((id) => map.getLayer(id));
      const cluster = map.getLayer(clusterLayer)
        ? map.queryRenderedFeatures(event.point, { layers: [clusterLayer] })[0]
        : undefined;
      if (state.terminalPick && map.getLayer('noc-marker')) {
        const candidates = map.queryRenderedFeatures(event.point, { layers: ['noc-marker'] }).filter(feature =>
          typeof feature.properties.asset_id === 'number' && state.terminalPick?.has(feature.properties.asset_id));
        const unique = new Set(candidates.map(feature => feature.properties.asset_id));
        if (unique.size > 1) {
          state.onNotice('Há mais de uma caixa neste ponto. Amplie o mapa ou cancele e escolha pelo código na lista.', true);
          return;
        }
        const terminal = candidates[0];
        if (terminal) {
          state.onSelect({ name: String(terminal.properties.name), detail: String(terminal.properties.detail ?? ''),
            kind: terminal.properties.kind, assetId: terminal.properties.asset_id });
          return;
        }
        if (!cluster) { state.onSelect(null); return; }
      }
      const hit = cluster ?? (layers.length ? map.queryRenderedFeatures(event.point, { layers })[0] : undefined);
      if (!hit) {
        state.onSelect(null);
      } else if (cluster && hit.geometry.type === 'Point') {
        const source = map.getSource<GeoJSONSource>(clusterSource);
        try {
          const zoom = await source?.getClusterExpansionZoom(hit.properties.cluster_id);
          if (!stopped && zoom !== undefined && source === map.getSource(clusterSource)) {
            map.easeTo({ center: hit.geometry.coordinates as Coordinate, zoom: zoom + 0.1 });
            state.onCluster();
          }
        } catch {
          // The cluster can disappear after a layer toggle while the worker resolves it.
        }
      } else {
        state.onSelect({
          name: String(hit.properties.name ?? 'Feição importada'),
          detail: String(hit.properties.detail ?? ''),
          kind: hit.properties.kind as Selection['kind'],
          assetId: typeof hit.properties.asset_id === 'number' ? hit.properties.asset_id : undefined,
        });
      }
    }

    map.on('click', onMapClick);

    function onMapContextMenu(event: MapMouseEvent) {
      const state = latest.current;
      if (state.draft || state.onPick) return;
      const layers = selectableLayers.filter((id) => map.getLayer(id));
      const hit = layers.length ? map.queryRenderedFeatures(event.point, { layers })[0] : undefined;
      if (!hit || hit.properties?.cluster_id !== undefined) return;
      const original = event.originalEvent as MouseEvent;
      state.onContextMenu?.({
        x: original.clientX,
        y: original.clientY,
        selection: {
          name: String(hit.properties?.name ?? 'Feição importada'),
          detail: String(hit.properties?.detail ?? ''),
          kind: hit.properties?.kind as Selection['kind'],
          assetId: typeof hit.properties?.asset_id === 'number' ? hit.properties.asset_id : undefined,
        },
      });
      original.preventDefault();
    }

    map.on('contextmenu', onMapContextMenu);

    async function loadStyle(id: BaseId): Promise<StyleSpecification> {
      const cached = cache.get(id);
      if (cached) return cached;
      if (id === 'satellite') {
        const style = satelliteStyle();
        if (!style) throw new Error('Fonte satélite não configurada');
        return style;
      }
      const url = baseUrlFor(id);
      if (!url) throw new Error('Estilo indisponível');
      const response = await fetch(url, {
        signal: AbortSignal.any([styleAbort.signal, AbortSignal.timeout(8000)]),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      if (!response.ok) throw new Error('Estilo indisponível');
      const style = await response.json() as StyleSpecification & { attribution?: string };
      if (style.version !== 8 || !style.sources || !Array.isArray(style.layers)) throw new Error('Estilo inválido');
      style.attribution = styleAttribution;
      cache.set(id, style);
      return style;
    }

    async function applyBase(next: BaseId) {
      if (next === 'schematic') {
        if (currentBaseRef.current !== null) showSchematic();
        return;
      }
      if (next === currentBaseRef.current) return;
      const previousStatus = statusRef.current;
      const generation = ++epoch;
      setStatus('loading');
      try {
        const style = await loadStyle(next);
        if (stopped || generation !== epoch || next !== baseRef.current) return;
        external = true;
        externalTiles = false;
        window.clearTimeout(tileDeadline);
        map.setStyle(structuredClone(style), { diff: false });
        currentBaseRef.current = next;
        tileDeadline = window.setTimeout(() => {
          if (!stopped && generation === epoch && external && !externalTiles) showSchematic();
        }, 9000);
      } catch {
        if (stopped || generation !== epoch || next !== baseRef.current) return;
        const fallback = currentBaseRef.current ?? 'schematic';
        const label = next === 'satellite' ? 'Satélite' : next === 'custom' ? 'personalizada' : (BASE_STYLES.find((style) => style.id === next as BaseStyleId)?.label ?? 'base');
        latest.current.onBaseChange(fallback);
        if (currentBaseRef.current === null) {
          setStatus('offline');
          latest.current.onNotice(`Não foi possível carregar a base ${label}. Mantida a base esquemática.`, true);
        } else {
          setStatus(previousStatus === 'offline' || previousStatus === 'unavailable' ? previousStatus : 'online');
          latest.current.onNotice(`Não foi possível carregar a base ${label}. Mantida a base atual.`, true);
        }
      }
    }

    applyBaseRef.current = applyBase;

    setStatus(baseRef.current === 'schematic' ? 'offline' : 'loading');

    return () => {
      stopped = true;
      window.removeEventListener('mouseup', releaseGrab);
      window.clearTimeout(tileDeadline);
      styleAbort.abort();
      animator.current?.dispose();
      animator.current = null;
      stopRupturePulse.current?.();
      stopRupturePulse.current = null;
      map.remove();
      instance.current = null;
      zoomTarget.current = null;
      currentBaseRef.current = null;
      applyBaseRef.current = async () => {};
      if (import.meta.env.DEV) {
        const targetWindow = window as unknown as { __soulMap?: LibreMap };
        if (targetWindow.__soulMap === map) delete targetWindow.__soulMap;
      }
    };
  }, []);

  useEffect(() => {
    if (!instance.current) return;
    void applyBaseRef.current(base);
  }, [base]);

  useEffect(() => {
    const map = instance.current;
    if (map) syncViewport(map, props);
  }, [props.visible, props.network, props.networkStatus, useSmart]);

  useEffect(() => {
    if (instance.current) syncZoomAlarmLayer(instance.current, summary);
  }, [summary]);

  useEffect(() => {
    instance.current?.getSource<GeoJSONSource>(clusterSource)?.setClusterOptions({
      cluster: props.clustering, clusterMaxZoom: 16, clusterRadius: 38,
    });
  }, [props.clustering]);

  useEffect(() => {
    const map = instance.current;
    if (map) syncImports(map, props.imports);
  }, [props.imports]);

  useEffect(() => {
    const map = instance.current;
    if (!map) return;
    if (props.draft || props.onPick) {
      map.doubleClickZoom.disable();
      map.getCanvas().style.cursor = 'crosshair';
    } else {
      map.doubleClickZoom.enable();
      map.getCanvas().style.cursor = '';
    }
    syncPaths(map, props.paths, props.draft);
  }, [props.paths, props.draft, props.onPick]);

  useEffect(() => {
    const map = instance.current;
    if (map) syncSearch(map, props.searchPoint);
  }, [props.searchPoint]);

  useEffect(() => {
    const map = instance.current;
    if (map) syncTrace(map, props.trace);
  }, [props.trace]);
  useEffect(() => {
    const map = instance.current;
    if (map) {
      syncSuspects(map, props.suspects);
      stopRupturePulse.current?.();
      stopRupturePulse.current = playRupturePulse(map, props.suspects);
    }
  }, [props.suspects]);

  useEffect(() => {
    if (instance.current) syncHeatmap(instance.current, props.heatmap);
  }, [props.heatmap]);
  useEffect(() => {
    if (instance.current) syncFiberUsage(instance.current,props.fiberUsage);
  },[props.fiberUsage]);
  useEffect(() => {
    if (instance.current) syncPonColors(instance.current,props.ponColors);
  },[props.ponColors]);
  useEffect(() => {
    if (instance.current) dimBaseCables(instance.current,Boolean(props.fiberUsage || props.ponColors));
  },[props.fiberUsage,props.ponColors]);
  useEffect(() => {
    if (instance.current) syncOpticalQuality(instance.current,props.opticalQuality);
  },[props.opticalQuality]);
  useEffect(() => {
    if (instance.current) syncPreventive(instance.current, props.preventive);
  }, [props.preventive]);
  useEffect(() => {
    if (instance.current) syncMaintenance(instance.current, props.maintenance);
  }, [props.maintenance]);

  useEffect(() => {
    animator.current?.update(props.visible.backbone ? props.backboneTraffic ?? null : null);
  }, [props.visible.backbone, props.backboneTraffic]);

  return (
    <>
      <div className="map-canvas" data-testid="map-canvas" data-base={base} aria-busy={!ready && !unavailable} ref={target} />
      {props.smartZoomControls !== false && <section className="smart-map-zoom" aria-label="Detalhes por zoom">
        <button type="button" aria-pressed={smartEnabled} onClick={() => {
          const enabled = !smartEnabled;
          setSmartEnabled(enabled);
          try { localStorage.setItem(zoomPreference, enabled ? 'on' : 'off'); } catch { /* armazenamento indisponível */ }
        }}>Zoom inteligente</button>
        {smartEnabled && <p>{useSmart && band !== 'manual' ? zoomLabels[band] : 'Visualização completa temporária'}</p>}
        {summary && (summary.health !== 'live' ? <p>{alarmLabels[summary.health]}</p> : <details>
          <summary>Alarmes ativos no recorte: {summary.total}</summary>
          <div className="smart-map-zoom-regions">
            {summary.unplaced > 0 && <p>{summary.unplaced} sem POP visível no mapa</p>}
            {summary.regions.length > 0 && <ul>{summary.regions.map(region => <li key={region.name}>
              <strong>{region.name}: {region.count}</strong>
              <ul>{region.sites.map(site => <li key={site.id}>{site.code}: {site.count}</li>)}</ul>
            </li>)}</ul>}
          </div>
        </details>)}
      </section>}
      {trafficStatus && <p className="map-backbone-traffic-status" role="status">
        {trafficStatus === 'demo' ? 'Backbone · tráfego simulado' : 'Backbone · utilização medida pelo Zabbix'}
      </p>}
      {unavailable && <p className="webgl-error" role="alert">O navegador precisa de WebGL para exibir o mapa.</p>}
    </>
  );
}
