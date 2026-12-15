import type { FeatureCollection } from 'geojson';
import {
  AttributionControl, Map as LibreMap, ScaleControl, type GeoJSONSource, type MapMouseEvent, type StyleSpecification,
} from 'maplibre-gl';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { BASE_STYLES, baseUrlFor, satelliteStyle, satelliteSourceId, schematicStyle, styleAttribution, type BaseId, type BaseStyleId } from './basemap';
import { demoEnabled } from './demoMode';
import { createBackboneTrafficAnimator, type BackboneTrafficFrame, type BackboneTrafficStatus } from './backboneTraffic';
import './backboneTraffic.css';
import { installHeatmap, syncHeatmap } from './heatmapLayer';
import { installMaintenance, syncMaintenance } from './maintenanceLayer';
import { installPreventive, syncPreventive } from './preventiveLayer';
import { center, type Coordinate, type NetworkInfo } from './data';
import { geographicBounds } from './geography';
import { containsViewport, denseMapThreshold, detailedMapZoom, paddedViewport, type Viewport } from './mapPerformance';
import {
  clusterLayer, clusterSource, installLayers, selectableLayers, syncImports, syncNetwork, syncPaths, syncSearch, syncTrace, syncSuspects, type MapLayers,
} from './mapLayers';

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
  fit: (collection: FeatureCollection) => void;
}

interface MapCanvasProps extends MapLayers {
  ref: Ref<MapActions>;
  backboneTraffic?: BackboneTrafficFrame | null;
  heatmap?: FeatureCollection | null;
  preventive?: FeatureCollection | null;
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
  function syncViewport(map: LibreMap, state: MapLayers, onlyMoved = false) {
    const last = renderedViewport.current;
    let next = last;
    if ((state.network?.nodes.length ?? 0) < denseMapThreshold || map.getZoom() < detailedMapZoom) {
      next = null;
    } else {
      const bounds = map.getBounds();
      const viewport = { west: bounds.getWest(), east: bounds.getEast(), south: bounds.getSouth(), north: bounds.getNorth() };
      if (!last || !containsViewport(last, viewport)) next = paddedViewport(viewport);
    }
    if (!onlyMoved || next !== last) {
      renderedViewport.current = next;
      syncNetwork(map, state.visible, state.network, next, state.networkStatus);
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
    fit: (collection) => {
      const map = instance.current;
      if (!map) return;
      const { clientWidth, clientHeight } = map.getContainer();
      const padding = Math.min(56, Math.floor(Math.min(clientWidth, clientHeight) / 4));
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
      installHeatmap(map);
      syncHeatmap(map, state.heatmap);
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
  }, [props.visible, props.network, props.networkStatus]);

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
    if (map) syncSuspects(map, props.suspects);
  }, [props.suspects]);

  useEffect(() => {
    if (instance.current) syncHeatmap(instance.current, props.heatmap);
  }, [props.heatmap]);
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
      {trafficStatus && <p className="map-backbone-traffic-status" role="status">
        {trafficStatus === 'demo' ? 'Backbone · tráfego simulado' : 'Backbone · utilização medida pelo Zabbix'}
      </p>}
      {unavailable && <p className="webgl-error" role="alert">O navegador precisa de WebGL para exibir o mapa.</p>}
    </>
  );
}
