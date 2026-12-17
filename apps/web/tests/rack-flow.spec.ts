import {expect,test} from '@playwright/test';
import {cableFlows,flowDuration} from '../src/rackFlowModel';
import type {Inventory} from '../src/inventory';
import type {PortLeds} from '../src/PortLed';
const coord=[-46.64,-23.55],rec={site_id:1,name:'',notes:'',geometry:{type:'Point',coordinates:coord},mount_id:2,slot_count:null,capacity:null,template_id:null};
const p=(id:number,asset_id:number,label:string)=>({id,asset_id,label,kind:'optical',direction:'out',cabling:{speed:10}});
const inv={
  sites:[{...rec,id:1,code:'POP-FLUXO',name:'POP teste'}],
  assets:[{...rec,id:2,kind:'rack',code:'RK-FLUXO',mount_id:null,capacity:8,slot_count:8},
    {...rec,id:3,kind:'switch',code:'SW-A',slot:7},{...rec,id:4,kind:'switch',code:'SW-B',slot:4},{...rec,id:5,kind:'dio',code:'DIO',slot:1}],
  ports:[p(31,3,'SFP 1'),p(32,3,'SFP 2'),p(33,3,'SFP 3'),p(34,3,'SFP 4'),p(41,4,'SFP 1'),p(42,4,'SFP 2'),p(43,4,'SFP 3'),{...p(51,5,'IN-01'),direction:'in'},{...p(52,5,'IN-02'),direction:'in'}],
  links:[{id:91,upstream_port_id:31,downstream_port_id:41,kind:'patch',fiber_id:null},
    {id:92,upstream_port_id:32,downstream_port_id:42,kind:'patch',fiber_id:null},
    {id:94,upstream_port_id:34,downstream_port_id:43,kind:'patch',fiber_id:null},
    {id:93,upstream_port_id:33,downstream_port_id:51,secondary_dio_port_id:52,kind:'patch',fiber_id:null}],
  cables:[],fibers:[],customers:[],services:[],ctos:[],backbone:[],cable_templates:[],equipment_templates:[]
};
const rate=(port_id:number,direction:'rx'|'tx',bps:number,valid_for_seconds=60)=>({port_id,direction,bps,valid_for_seconds,sample_at:1000});
const rates=[rate(31,'tx',2.5e9),rate(41,'rx',2.5e9),rate(41,'tx',0),rate(31,'rx',0),rate(33,'tx',1e9),rate(33,'rx',500e6)];
const state=(port_id:number,state:'online'|'offline',valid_for_seconds=60)=>({port_id,state,sample_at:1000,valid_for_seconds});
const states=[state(31,'online'),state(41,'online'),state(32,'online'),state(42,'offline'),state(33,'online'),state(34,'online'),state(43,'online')];

test('fluxo usa TX/RX, conserva incerteza e never infere tráfego pelo estado',()=>{
  const leds:PortLeds={mode:'live',connected:new Set([31,32,33,41,42]),states:new Map(states.map(s=>[s.port_id,s.state])),
    traffic:new Map(rates.map(r=>[`${r.port_id}:${r.direction}`,r]))};
  const flows=cableFlows(inv as unknown as Inventory,leds);
  expect(flows.get(91)).toMatchObject({state:'up',forward:{bps:2.5e9},reverse:{bps:0},capacity:10e9});
  expect(flows.get(92)).toMatchObject({state:'down',forward:null});
  expect(flows.get(93)).toMatchObject({state:'up',partial:true,forward:{bps:1e9}});
  expect(cableFlows(inv as unknown as Inventory,{...leds,traffic:new Map()}).get(91)).toMatchObject({state:'up',forward:null,reverse:null});
  expect(cableFlows(inv as unknown as Inventory,{...leds,mode:'demo'}).get(91)).toMatchObject({state:'unknown',forward:null});
  expect(cableFlows(inv as unknown as Inventory,{...leds,traffic:new Map([['31:tx',rate(31,'tx',2e9)],['41:rx',rate(41,'rx',0)]])}).get(91)).toMatchObject({state:'up',forward:null,conflicting:true});
  expect(flowDuration(8e9,1e10)).toBeLessThan(flowDuration(1e9,1e10));
});
test('rack e editor exibem pulsos reais, detalhes, expiração e preferência de movimento',async({page})=>{
  await page.setViewportSize({width:1440,height:1000});
  await page.route('**/api/v1/inventory',r=>r.fulfill({json:inv}));
  await page.route('**/api/v1/monitoring/port-states?site_id=1',r=>r.fulfill({json:{mode:'live',generated_at:1000,ports:states,traffic:rates.map(r=>({...r,valid_for_seconds:10}))}}));
  await page.routeWebSocket('**/api/v1/noc/stream',s=>s.close());
  await page.goto('/');
  await page.getByRole('textbox',{name:'Buscar endereço ou ativo'}).fill('POP-FLUXO');
  await page.getByRole('button',{name:/^POP-FLUXO/}).click();
  await page.getByRole('button',{name:'Abrir ambiente do POP'}).click();
  const rack=page.getByRole('region',{name:'Elevação do rack local'});
  await rack.getByRole('button',{name:'Elevação 2D'}).click();
  const path=rack.locator('[data-cabinet-cord="91"]');
  const tx = rack.locator('[data-cabinet-cord="93"]');
  const rx = rack.locator('[data-cabinet-duplex-rx="93"]');
  await expect(tx).toHaveAttribute('data-to-port','51');
  await expect(rx).toHaveAttribute('data-to-port','52');
  await expect(tx.locator('..').locator('[data-flow-direction="forward"]')).toHaveCount(1);
  await expect(rx.locator('..').locator('[data-flow-direction="reverse"]')).toHaveCount(1);
  for (const [path, portId] of [[tx,51],[rx,52]] as const) {
    const offset = await path.locator('..').locator('circle').last().evaluate((node, id) => {
      const a = node.getBoundingClientRect();
      const b = document.querySelector(`[data-cabinet-socket="${id}"]`)!.getBoundingClientRect();
      return Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2);
    }, portId);
    expect(offset).toBeLessThan(3);
  }
  await expect(rack.locator('[data-led-port="31"]')).toHaveCSS('animation-name','rack-link-led-pulse');
  await expect(rack.locator('[data-led-port="34"]')).toHaveAttribute('data-led-state','online');
  await expect(rack.locator('[data-led-port="34"]')).toHaveCSS('animation-name','none');
  await expect(rack.locator('[data-led-port="42"]')).toHaveCSS('animation-name','none');
  await expect(rack.locator('[data-led-port="52"]')).toHaveCount(0);
  await expect(path).toHaveAttribute('data-flow-state','up');
  await expect(rack.locator('[data-cabinet-cord="92"]')).toHaveAttribute('data-flow-state','down');
  await expect(path.locator('..').locator('[data-flow-direction="forward"]')).toHaveCount(1);
  await expect(path.locator('..').locator('[data-flow-direction="reverse"]')).toHaveCount(0);
  await rack.getByRole('button',{name:'Tráfego: SW-A · SFP 1 ↔ SW-B · SFP 1'}).focus();
  await page.keyboard.press('Enter');
  await expect(rack.getByRole('region',{name:'Tráfego do cordão'})).toContainText('2,5 Gbps');
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(path.locator('..').locator('[data-flow-direction="forward"]')).toHaveCSS('display','none');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await rack.getByRole('button',{name:'Cabeamento',exact:true}).click();
  const editor=rack.getByRole('region',{name:'Editor de cabeamento do rack'});
  await expect(editor.locator('[data-wire-link="91"]').locator('..').locator('[data-flow-direction="forward"]')).toHaveCount(1);
  await rack.getByLabel('Animar tráfego real').uncheck();
  await expect(editor.locator('[data-flow-direction]')).toHaveCount(0);
  await expect(editor.locator('[data-led-port="31"]')).toHaveCSS('animation-name','none');
  await rack.getByLabel('Animar tráfego real').check();
  await expect(editor.locator('[data-flow-direction]')).not.toHaveCount(0);
  if(process.env.SOUL_VISUAL_SCREENSHOTS)await page.screenshot({path:process.env.SOUL_VISUAL_SCREENSHOTS+'/rack-trafego.png'});
  await expect(editor.locator('[data-flow-direction]')).toHaveCount(0,{timeout:13_000});
  await expect(editor.locator('[data-wire-link="91"]')).toHaveAttribute('data-flow-state','up');
  await expect(editor.locator('[data-led-port="31"]')).toHaveCSS('animation-name','none');
});

const qsfpPort = (id:number, asset_id:number, label:string, module = false) => ({
  ...p(id, asset_id, label),
  ...(module ? {module_form_factor:'QSFP28', module_profile_label:'QSFP28 ZR4 80 km',
    cabling:{speed:100, connector:'LC-UPC', form:'DUPLEX'}} : {}),
});

for (const failPhoto of [false, true]) {
  test(`terminações de 100G no S6730-H24X6C: ${failPhoto ? 'fallback sem foto' : 'módulo e soquetes à direita'}`, async ({page}) => {
    const model = 'S6730-H24X6C';
    const inventory = {
      ...inv,
      assets: inv.assets.map(a => a.kind === 'switch' ? {...a, vendor:'Huawei', model:a.id === 3 ? model : `Switch Huawei CloudEngine ${model} 100GB`} : a),
      ports: [
        qsfpPort(31,3,'100GE0/0/1',true), qsfpPort(32,3,'100GE0/0/2'), qsfpPort(33,3,'100GE0/0/6'),
        qsfpPort(41,4,'100GE0/0/1',true), qsfpPort(42,4,'100GE0/0/2'),
      ],
      links: inv.links.slice(0,2),
    };
    if (failPhoto) await page.route('**/huawei-s6730-h24x6c.webp', r => r.abort());
    await page.route('**/api/v1/inventory', r => r.fulfill({json:inventory}));
    await page.route('**/api/v1/monitoring/port-states?site_id=1', r => r.fulfill({json:{mode:'live',generated_at:1000,ports:states,traffic:rates}}));
    await page.routeWebSocket('**/api/v1/noc/stream', s => s.close());
    await page.setViewportSize({width:1440,height:1000});
    await page.goto('/');
    await page.getByRole('textbox',{name:'Buscar endereço ou ativo'}).fill('POP-FLUXO');
    await page.getByRole('button',{name:/^POP-FLUXO/}).click();
    await page.getByRole('button',{name:'Abrir ambiente do POP'}).click();
    const rack = page.getByRole('region',{name:'Elevação do rack local'});
    await rack.getByRole('button',{name:'Elevação 2D'}).click();
    if (!failPhoto) await expect(rack.locator('img[data-rack-calibrated]')).toHaveCount(2);
    await expect(rack.locator('[data-cabinet-cord="91"]')).toBeVisible();
    const a = rack.locator('[data-cabinet-socket="31"]:visible');
    const b = rack.locator('[data-cabinet-socket="32"]:visible');
    const device = rack.locator('[data-rack-device-id="3"]');
    const rel = async (id: number, end: 'first' | 'last') => rack.locator('[data-cabinet-cord="91"]').locator('..')
      .locator('circle')[end]().evaluate((node, id) => {
        const a = node.getBoundingClientRect();
        const b = [...document.querySelectorAll(`[data-cabinet-socket="${id}"]`)].find(el => el.getBoundingClientRect().width)!.getBoundingClientRect();
        return Math.hypot(a.x+a.width/2-b.x-b.width/2, a.y+a.height/2-b.y-b.height/2);
      }, id);
    if (!failPhoto) {
      const first = (await a.boundingBox())!, second = (await b.boundingBox())!, chassis = (await device.boundingBox())!;
      const photo = (await device.locator('img').boundingBox())!;
      const scale = Math.min(photo.width/1200, photo.height/112);
      const expected = {x:photo.x+photo.width/2+(1013-600)*scale, y:photo.y+photo.height/2+(43-56)*scale};
      expect(first.x).toBeGreaterThan(chassis.x + chassis.width*.8);
      expect(Math.hypot(first.x+first.width/2-expected.x, first.y+first.height/2-expected.y)).toBeLessThan(1.5);
      expect(Math.abs(first.x-second.x)).toBeLessThan(1);
      expect(second.y-first.y).toBeGreaterThan(5);
      await expect(rack.locator('[data-rack-module="31"]')).toBeVisible();
      await expect(rack.locator('[data-rack-module="32"]')).toHaveCount(0);
      await expect(rack.locator('[data-rack-module="31"] > i:visible')).toHaveCount(2);
      expect(await rel(31,'first')).toBeLessThan(2);
      expect(await rel(41,'last')).toBeLessThan(2);
      if(process.env.SOUL_VISUAL_SCREENSHOTS) await rack.locator('.rack-cabinet-stage').screenshot({path:process.env.SOUL_VISUAL_SCREENSHOTS+'/rack-100g-qsfp.png'});
      await rack.getByRole('button',{name:'Rack 3D',exact:true}).click();
      expect(await rel(31,'first')).toBeLessThan(3);
    } else {
      await expect(rack.locator('[data-calibrated-port="31"]')).not.toBeVisible();
      await expect(a).toBeVisible();
      expect(await rel(31,'first')).toBeLessThan(2);
    }
  });
}
