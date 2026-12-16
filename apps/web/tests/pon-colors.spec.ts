import { expect, test } from '@playwright/test';
import type { Asset, CableRecord, Fiber, Inventory, InventoryLink, Port } from '../src/inventory';
import { indexPonColors, ponColorView, ponMixedColor, ponUnknownColor } from '../src/ponColors';

const asset = (id:number,kind:Asset['kind'],mount_id:number|null = null): Asset => ({
  id,code:`${kind.toUpperCase()}-${id}`,name:'Ativo sintético',notes:'',kind,mount_id,
  geometry:{type:'Point',coordinates:[-38+id/1000,-4]},site_id:1,cto_capacity:null,capacity:null,vendor:null,
  model:null,template_id:null,serial_number:null,slot_count:null,slot:null,
});
const port = (id:number,asset_id:number,kind:Port['kind'],direction:Port['direction']): Port => ({
  id,asset_id,label:kind==='pon'?'0/0/1':`Porta ${id}`,kind,direction,notes:'',technology:'',media:'',
  connector:null,tx_class:null,tx_power_dbm:null,rx_power_dbm:null,min_rx_dbm:null,max_loss_db:null,
  zabbix_item_key:null,zabbix_metric_role:null,zabbix_max_age_seconds:180,revision:1,updated_at:null,
});
const cable=(id:number):CableRecord=>({
  id,code:`CABO-${id}`,name:'Cabo sintético',notes:'',geometry:{type:'LineString',coordinates:[[-38,-4],[-38+id/1000,-4]]},
  pole_ids:[],template_id:null,reserve_m:0,route_m:100,
});
const edge = (id:number,upstream_port_id:number,downstream_port_id:number,kind:InventoryLink['kind'],fiber_id:number|null=null):InventoryLink=>(
  {id,upstream_port_id,downstream_port_id,kind,fiber_id,notes:''});
const fiber = (id:number,cable_id:number,strand:number):Fiber=>({id,cable_id,strand,inventory_state:'free'});
const net = (): Inventory => ({
  assets:[asset(1,'olt'),asset(2,'olt'),asset(21,'cto'),asset(22,'cto'),asset(23,'cto'),asset(24,'cto'),asset(30,'splitter',21),asset(31,'splitter',22)],
  ports:[port(101,1,'pon','out'),port(102,2,'pon','out'),port(301,30,'optical','in'),port(302,30,'optical','out'),
    port(311,31,'optical','in'),port(231,23,'optical','in'),port(241,24,'optical','in')],
  cables:[cable(1),cable(2),cable(3)],
  fibers:[fiber(1,1,1),fiber(2,1,2),fiber(3,2,1),fiber(4,3,1)],
  links:[edge(1,101,301,'fiber',1),edge(2,102,231,'fiber',2),edge(3,301,302,'split'),edge(4,302,311,'fiber',3)],
  sites:[],customers:[],services:[],ctos:[],equipment_templates:[],cable_templates:[],backbone:[],
});

test('cores PON seguem cascata, mantêm capa compartilhada neutra e distinguem portas homônimas de OLTs diferentes', () => {
  const index=indexPonColors(net());
  const all=ponColorView(index);
  const details=Object.fromEntries(all.data.features.map(f=>[f.id,f.properties]));
  expect(details['cable:1']).toMatchObject({state:'mixed',color:ponMixedColor,pon_count:2,pon_id:null});
  expect(details['cable:2']).toMatchObject({state:'single',pon_id:101});
  expect(details['cable:3']).toMatchObject({state:'unknown',color:ponUnknownColor});
  expect(details['cto:21'].pon_id).toBe(101);
  expect(details['cto:22'].pon_id).toBe(101);
  expect(details['cto:23'].pon_id).toBe(102);
  expect(details['cto:24'].pon_id).toBeNull();
  expect(details['cto:21'].color).not.toBe(details['cto:23'].color);
  expect(all.branches.map(b=>[b.olt,b.label,b.cables,b.ctos])).toEqual([
    ['OLT-1','0/0/1',2,2],['OLT-2','0/0/1',1,1],
  ]);
  const focus=ponColorView(index,{selectedPonId:102,cableIds:new Set([1]),ctoIds:new Set([23])});
  expect(focus.data.features.map(f=>f.id)).toEqual(['cable:1','cto:23']);
  expect(focus.data.features[0].properties.state).toBe('mixed');
  expect(ponColorView(index,{showCables:false,showCtos:false}).data.features).toHaveLength(0);
});

test('cabo parcialmente documentado e CTO de caminhos ambíguos ficam cinza', () => {
  const data=net();
  data.fibers.push({...fiber(12,2,2),status:'occupied'});
  data.links.push(edge(5,241,311,'patch'));
  data.assets.push({...asset(99,'cto'),geometry:{type:'Point',coordinates:[0,0]}});
  const all=ponColorView(indexPonColors(data));
  const details=Object.fromEntries(all.data.features.map(f=>[f.id,f.properties]));
  expect(details['cable:2']).toMatchObject({state:'unknown',pon_id:null});
  expect(details['cto:22']).toMatchObject({state:'unknown',pon_id:null});
  expect(details['cto:99']).toBeUndefined();
  expect(details['cto:21'].pon_id).toBe(101);
});

test('uma CTO com ingresso conhecido e outro ambíguo não recebe cor exclusiva', () => {
  const data=net();
  data.ports.push(port(212,21,'optical','in'),port(401,24,'optical','out'));
  data.links.push(edge(7,401,212,'patch'));
  const details=Object.fromEntries(ponColorView(indexPonColors(data)).data.features.map(f=>[f.id,f.properties]));
  expect(details['cto:21']).toMatchObject({state:'unknown',pon_count:1,pon_id:null});
});

test('fibra de estado indefinido impede cor exclusiva; PONs além da paleta recebem cores adicionais', () => {
  const data=net();
  data.fibers.push({id:19,cable_id:2,strand:2});
  const details=Object.fromEntries(ponColorView(indexPonColors(data)).data.features.map(f=>[f.id,f.properties]));
  expect(details['cable:2']).toMatchObject({state:'unknown',pon_id:null});
  for (let k=0;k<20;k++) data.ports.push({...port(800+k,1,'pon','out'),label:`PON ${k+3}`});
  const index=indexPonColors(data);
  expect(new Set(index.branches.map(b=>b.color)).size).toBe(index.branches.length);
});
