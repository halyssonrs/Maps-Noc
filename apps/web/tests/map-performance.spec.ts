import { expect, test } from '@playwright/test';
import type { GeoJSONSource, Map } from 'maplibre-gl';

test('12 mil ativos ficam agrupados no panorama e recortados no detalhe sem perder o inventário', async ({ page }) => {
  const site = { id: 1, code: 'POP-FICTICIO', name: 'POP de teste', geometry: { type: 'Point', coordinates: [-46.61,-23.55] } };
  const records = Array.from({ length: 12_000 }, (_, i) => ({
    id: i+1, kind: 'pole', code: `POSTE-SINTETICO-${i+1}`, name: `Poste ${i+1}`, site_id: null,
    geometry: { type: 'Point', coordinates: [-46.61 + Math.floor(i / 1200) * .12 + (i % 20) * .00004, -23.55 + (i % 60) * .00003] },
  }));
  let snapshots = 0;
  await page.route('**/api/v1/inventory', route => {
    snapshots++;
    return route.fulfill({json:{sites:[site],assets:records,ports:[],cables:[],customers:[
      { ...site, code: 'CLIENTE-RESERVADO', id: 2 },
    ],fibers:[],services:[],links:[],ctos:[],backbone:[],equipment_templates:[],cable_templates:[]}});
  });
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({status:503,json:{}}));
  await page.route('**/api/v1/netbox/periodic', route => route.fulfill({status:404,json:{}}));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  const snapshot = () => page.evaluate(async () => {
    const map = (window as unknown as { __soulMap?: Map }).__soulMap;
    const source = map?.getSource<GeoJSONSource>('noc-nodes');
    const data = await source?.getData();
    if (data?.type !== 'FeatureCollection') return null;
    const ids = data.features.map(f=>f.id);
    return {
      count: ids.length, first: ids.includes('asset:1'), last: ids.includes('asset:12000'),
      site: ids.includes('site:1'), private: data.features.some(f=>f.properties?.kind==='customer'),
    };
  });
  async function zoom(lon: number, z: number) {
    await page.evaluate(([lng, zoom]) => {
      (window as unknown as { __soulMap: Map }).__soulMap.jumpTo({center:[lng, -23.5491], zoom});
    }, [lon,z]);
  }
  const full = {count:12001,first:true,last:true,site:true,private:false};
  await expect.poll(snapshot,{timeout:30_000}).toEqual(full);
  await zoom(-46.61, 17.8);
  await expect.poll(snapshot,{timeout:30_000}).toMatchObject({first:true,last:false,site:true,private:false});
  expect((await snapshot())?.count).toBeLessThan(2000);
  await zoom(-45.53, 17.8);
  await expect.poll(snapshot,{timeout:30_000}).toMatchObject({first:false,last:true,site:false,private:false});
  await zoom(-46.61, 12);
  await expect.poll(snapshot,{timeout:30_000}).toEqual(full);
  expect(snapshots).toBe(1);
});

test('uma mudança de telemetria atualiza apenas a feição alterada', async ({page})=>{
  const point = {type:'Point', coordinates:[-46.61,-23.55]};
  await page.route('**/api/v1/inventory',r=>r.fulfill({json:{
    sites:[],assets:[{id:11,code:'OLT-DEMO',kind:'olt',name:'OLT de teste',geometry:point},
      {id:12,code:'ONT-DEMO',kind:'ont',name:'ONT de teste',geometry:point}],
    ports:[],cables:[],customers:[],fibers:[],services:[],links:[],ctos:[],backbone:[],
    equipment_templates:[],cable_templates:[],
  }}));
  let state = 'online';
  await page.route('**/api/v1/monitoring/status',r=>r.fulfill({json:{
    sync:{mode:'demo'},assets:[{asset_id:11,status:state,host_id:'1'}, {asset_id:12,status:'online',host_id:'2'}],
  }}));
  await page.route('**/api/v1/netbox/periodic',r=>r.fulfill({status:404,json:{}}));
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  const status = () => page.evaluate(async ()=>{
    const source=(window as unknown as {__soulMap?: Map}).__soulMap?.getSource<GeoJSONSource>('noc-nodes');
    const data=await source?.getData();
    return data?.type==='FeatureCollection' ? data.features.find(f=>f.id==='asset:11')?.properties?.operational_status : null;
  });
  await expect.poll(status,{timeout:20_000}).toBe('online');
  await page.evaluate(()=>{
    const ctx = window as unknown as {__soulMap: Map; mapUpdates?: {diffs:unknown[]; resets:number}};
    const source=ctx.__soulMap.getSource<GeoJSONSource>('noc-nodes')!;
    const updates={diffs:[] as unknown[],resets:0};
    ctx.mapUpdates=updates;
    const diff=source.updateData.bind(source), reset=source.setData.bind(source);
    source.updateData=((data:Parameters<GeoJSONSource['updateData']>[0])=>{
      updates.diffs.push(data);return diff(data);
    }) as GeoJSONSource['updateData'];
    source.setData=((data:Parameters<GeoJSONSource['setData']>[0])=>{
      updates.resets++;return reset(data);
    }) as GeoJSONSource['setData'];
  });
  state='offline';
  await page.getByRole('button',{name:'Zabbix',exact:true}).click();
  await expect.poll(status,{timeout:20_000}).toBe('offline');
  const changes=await page.evaluate(()=>(window as unknown as {mapUpdates:{diffs:unknown[];resets:number}}).mapUpdates);
  expect(changes).toEqual({resets:0,diffs:[{add:[],remove:[],update:[{
    id:'asset:11',addOrUpdateProperties:[{key:'operational_status',value:'offline'}],removeProperties:[],
  }]}]});
});
