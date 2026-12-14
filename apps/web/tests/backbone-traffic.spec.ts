import { expect, test } from '@playwright/test';
import { backboneTrafficFrame } from '../src/backboneTraffic';
import type { Inventory } from '../src/inventory';
import type { Snapshot } from '../src/noc';

const line = { id: 4, code: 'BB-PILOTO', capacity_bps: 100e9, geometry: {
  type: 'LineString', coordinates: [[-46.68,-23.55],[-46.64,-23.53]],
} } as Inventory['backbone'][number];
const inventory = {
  sites:[], assets:[], ports:[], cables:[], customers:[], fibers:[], links:[], services:[],
  ctos:[], equipment_templates:[], cable_templates:[], backbone:[line],
};
const sample = (mode: 'live' | 'demo' = 'live'): Snapshot => {
  const now = Math.floor(Date.now() / 1000);
  return {
    type:'snapshot', generated_at:now, sites:[], olts:[], ports:[], onus:[], ctos:[], alarms:[], sessions:[],
    asset_states:{}, asset_sites:{}, scope_assets:{}, scope_cables:{},
    zabbix:{mode,last_success:now-2,state:'fresh'}, radius:'disabled',
    backbone:[{
      id:4,code:'BB-PILOTO',capacity_bps:100e9,site_a:null,site_z:null,
      rx_bps:0,tx_bps:88e9,state:'high',traffic_expires_at:now+120,
      mapping:{host_id:'10',rx_key:'pilot.rx',tx_key:'pilot.tx',unit:'bps',max_age_seconds:120},
    }],
  };
};

test('load bucket and expiry require matched, positive and fresh Zabbix traffic', () => {
  const frame = sample();
  expect(backboneTrafficFrame(frame,'live',[line])?.links[0].properties.group).toBe(2);
  expect(backboneTrafficFrame(frame,'connecting',[line])).toBeNull();
  expect(backboneTrafficFrame(frame,'unavailable',[line])).toBeNull();
  expect(backboneTrafficFrame(frame,'live',[])).toBeNull();
  for (const link of [{...frame.backbone[0],tx_bps:null},{...frame.backbone[0],tx_bps:0},
    {...frame.backbone[0],state:'stale' as const},{...frame.backbone[0],traffic_expires_at:null},
    {...frame.backbone[0],traffic_expires_at:frame.generated_at-5},{...frame.backbone[0],mapping:null}]) {
    expect(backboneTrafficFrame({...frame,backbone:[link]},'live',[line])).toBeNull();
  }
  expect(backboneTrafficFrame({...frame,zabbix:{...frame.zabbix,mode:undefined}},'live',[line])).toBeNull();
  expect(backboneTrafficFrame(sample('demo'),'live',[line])?.mode).toBe('demo');
});

test('limits the number of animated links ordered by utilization', () => {
  const frame = sample();
  const links = Array.from({length:100}, (_,id) => ({...frame.backbone[0],id:id+1,tx_bps:(id+1)*1e9}));
  const geometries = links.map(({id}) => ({...line,id}));
  const active = backboneTrafficFrame({...frame,backbone:links},'live',geometries)!;
  expect(active.links).toHaveLength(72);
  expect(active.links[0].id).toBe(100);
  expect(active.links.at(-1)?.id).toBe(29);
});

test('starts only on request, pauses without movement, labels demo and expires while connected', async ({page}) => {
  await page.clock.install();
  await page.route('**/api/v1/monitoring/status', route => route.fulfill({status:503,json:{}}));
  await page.route('**/api/v1/inventory', route => route.fulfill({json:inventory}));
  let push: ((snapshot: Snapshot | {type:'unavailable'}) => void) | undefined;
  await page.routeWebSocket('**/api/v1/noc/stream', socket => {
    push = value => socket.send(JSON.stringify(value));
    push(sample());
  });
  await page.goto('/');
  const toggle = page.getByRole('switch',{name:'Animar tráfego do backbone'});
  const label = page.getByText('Backbone · utilização medida pelo Zabbix',{exact:true});
  await expect(toggle).not.toBeChecked();
  await expect(label).toHaveCount(0);
  await toggle.check();
  await expect(label).toBeVisible();
  const alpha = () => page.evaluate(() => {
    const map = (window as any).__soulMap;
    return Number(map?.getPaintProperty('noc-backbone-traffic-2','line-opacity') ?? 0);
  });
  await expect.poll(alpha).toBeGreaterThan(.23);
  const current = await alpha();
  await expect.poll(alpha).not.toBe(current);
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(label).toHaveCount(0);
  await expect.poll(alpha).toBe(0);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await expect(label).toBeVisible();
  push?.({type:'unavailable'});
  await expect(label).toHaveCount(0);
  await expect.poll(alpha).toBe(0);
  push?.(sample('demo'));
  const demo = page.getByText('Backbone · tráfego simulado',{exact:true});
  await expect(demo).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(demo).toHaveCount(0);
  await expect.poll(alpha).toBe(0);
});
