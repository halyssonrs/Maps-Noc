import type { ExpressionSpecification, GeoJSONSource, Map } from 'maplibre-gl';
import { ponUnknownColor, type PonColorCollection } from './ponColors';

const sourceId='noc-pon-colors';
const lineId='noc-pon-colors-line';
const neutralCasingId='noc-pon-colors-neutral-casing';
const partialId='noc-pon-colors-neutral';
const pointId='noc-pon-colors-cto';
const empty:PonColorCollection={type:'FeatureCollection',features:[]};

export function installPonColors(map: Map) {
  if (!map.getSource(sourceId)) map.addSource(sourceId,{type:'geojson',data:empty});
  const color:ExpressionSpecification = ['to-color',['get','color'],ponUnknownColor];
  const before=map.getLayer('noc-import-fill')?'noc-import-fill':undefined;
  if (!map.getLayer(lineId)) map.addLayer({id:lineId,source:sourceId,type:'line',layout:{visibility:'none','line-cap':'round','line-join':'round'},
    filter:['all',['==',['get','kind'],'cable'],['==',['get','state'],'single']],
    paint:{'line-color':color,'line-width':['interpolate',['linear'],['zoom'],4,2.5,18,5.5],'line-opacity':.97}},before);
  if (!map.getLayer(neutralCasingId)) map.addLayer({id:neutralCasingId,source:sourceId,type:'line',
    layout:{visibility:'none','line-join':'round'},
    filter:['all',['==',['get','kind'],'cable'],['!=',['get','state'],'single']],
    paint:{'line-color':'#374254','line-width':['interpolate',['linear'],['zoom'],4,3.4,18,6.5]}},before);
  if (!map.getLayer(partialId)) map.addLayer({id:partialId,source:sourceId,type:'line',layout:{visibility:'none','line-join':'round'},
    filter:['all',['==',['get','kind'],'cable'],['!=',['get','state'],'single']],
    paint:{'line-color':color,'line-width':['interpolate',['linear'],['zoom'],4,3,18,6],'line-dasharray':[2,1],'line-opacity':.95}},before);
  if (!map.getLayer(pointId)) map.addLayer({id:pointId,source:sourceId,type:'circle',layout:{visibility:'none'},
    filter:['==',['get','kind'],'cto'],
    paint:{'circle-color':color,'circle-stroke-color':color,'circle-stroke-width':2.5,
      'circle-opacity':.18,'circle-stroke-opacity':.98,'circle-radius':['interpolate',['linear'],['zoom'],4,6,14,15,18,17]}},
    map.getLayer('noc-marker')?'noc-marker':undefined);
}

export function syncPonColors(map: Map, data: PonColorCollection | null | undefined) {
  const source=map.getSource(sourceId) as GeoJSONSource|undefined;
  if (!source) return;
  source.setData(data ?? empty);
  for (const id of [lineId,neutralCasingId,partialId,pointId]) {
    if (map.getLayer(id)) map.setLayoutProperty(id,'visibility',data?.features.length?'visible':'none');
  }
}
