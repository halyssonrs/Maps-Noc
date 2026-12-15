import type { FeatureCollection } from 'geojson';
import type { Map } from 'maplibre-gl';

const pulseId = 'noc-rupture-pulse';
const source = 'noc-suspects';

export function mountRuptureLayers(map: Map) {
  map.addLayer({ id: 'noc-rupture-corridor', source, type: 'line',
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'rupture_kind'], 'candidate']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['case', ['==', ['get', 'rupture_current'], true], '#ffad54', '#9aadc3'], 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 9, 18, 28], 'line-opacity': .20 } });
  map.addLayer({ id: pulseId, source, type: 'line',
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'rupture_pulse'], true]],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#feb56e', 'line-opacity': 0, 'line-width': 16 } });
  map.addLayer({ id: 'noc-rupture-candidate', source, type: 'line',
    filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'rupture_kind'], 'candidate']],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['case', ['==', ['get', 'rupture_current'], true], '#ffb563', '#adbcd0'], 'line-opacity': 1, 'line-width': 4, 'line-dasharray': [1.75, 1] } });
  map.addLayer({ id: 'noc-rupture-cto', source, type: 'circle',
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['==', ['get', 'rupture_kind'], 'cto']],
    paint: { 'circle-radius': 12, 'circle-opacity': .72,
      'circle-color': ['case', ['==', ['get', 'rupture_current'], true],
        ['match', ['get', 'rupture_status'], 'affected', '#e33b51', '#97641b'], '#667992'],
      'circle-stroke-color': ['case', ['==', ['get', 'rupture_current'], true],
        ['match', ['get', 'rupture_status'], 'affected', '#fff1f2', '#ffe5a3'], '#d6e2f1'],
      'circle-stroke-width': 2.5 },
  });
}

/** MapLibre draws the pulses, with a bounded 12 Hz paint-only clock.
 * Respect the tab and OS preferences. Static candidates remain visible. */
export function playRupturePulse(map: Map, collection: FeatureCollection | null | undefined) {
  if (!collection?.features.some(feature => feature.properties?.rupture_pulse === true)) return () => {};
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let timer: number | undefined;
  const reset = () => {
    if (timer !== undefined) window.clearInterval(timer);
    timer = undefined;
    if (map.getLayer(pulseId)) map.setPaintProperty(pulseId, 'line-opacity', 0);
  };
  function update() {
    reset();
    if (reduced.matches || document.visibilityState !== 'visible') return;
    timer = window.setInterval(() => {
      if (map.getLayer(pulseId)) {
        const cycle = (1 - Math.cos(performance.now() / 300)) / 2;
        map.setPaintProperty(pulseId, 'line-opacity', .08 + cycle * .48);
      }
    }, 84);
  }
  reduced.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  update();
  return () => {
    reduced.removeEventListener('change', update);
    document.removeEventListener('visibilitychange', update);
    reset();
  };
}
