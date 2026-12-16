import type { FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map } from 'maplibre-gl';
import { qualityColors } from './opticalQuality';

const id = 'noc-optical-quality';
const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
export function installOpticalQuality(map: Map) {
  if (!map.getSource(id)) map.addSource(id, {type:'geojson',data:empty});
  if (!map.getLayer(id)) map.addLayer({ id, type:'circle', source:id, layout:{visibility:'none'},
    paint:{
      'circle-radius':['interpolate',['linear'],['zoom'],4,8,12,14,18,20],
      'circle-color':['match',['get','quality'],'healthy',qualityColors.healthy,'warning',qualityColors.warning,'critical',qualityColors.critical,qualityColors.unknown],
      'circle-opacity':.36, 'circle-stroke-width':3, 'circle-stroke-opacity':.95,
      'circle-stroke-color':['match',['get','quality'],'healthy',qualityColors.healthy,'warning',qualityColors.warning,'critical',qualityColors.critical,qualityColors.unknown],
    }
  },map.getLayer('noc-pop-site') ? 'noc-pop-site' : undefined);
}
export function syncOpticalQuality(map: Map, data: FeatureCollection | null | undefined) {
  const source=map.getSource(id) as GeoJSONSource | undefined;
  if (!source || !map.getLayer(id)) return;
  source.setData(data ?? empty);
  map.setLayoutProperty(id,'visibility',data?.features.length?'visible':'none');
}
