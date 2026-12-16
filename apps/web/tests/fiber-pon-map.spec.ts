import { expect, test, type Page } from '@playwright/test';

const point = (lon:number,lat=-4.5) => ({type:'Point',coordinates:[lon,lat]});
const line = (a:number,b:number,lat=-4.5)=>({type:'LineString',coordinates:[[a,lat],[b,lat]]});
const site={id:1,code:'POP-TESTE',name:'POP de teste',city:'Teste',geometry:point(-38.1)};
const asset=(id:number,kind:string,lon:number)=>({id,kind,code:`${kind.toUpperCase()}-${id}`,name:`${kind.toUpperCase()}-${id}`,site_id:site.id,geometry:point(lon)});
const port=(id:number,asset_id:number,kind:string,direction:string,label:string)=>({id,asset_id,kind,direction,label,editor_fiber_id:null});
const fiber=(id:number,cable_id:number,strand:number,status?:string)=>({id,cable_id,strand,...(status?{status,inventory_state:status==='occupied'?'free':status}:{})});
const edge=(id:number,upstream_port_id:number,downstream_port_id:number,fiber_id:number|null)=>({id,upstream_port_id,downstream_port_id,fiber_id,kind:fiber_id===null?'patch':'fiber',notes:''});
const cable=(id:number,a:number,b:number,lat=-4.5)=>({id,code:`CABO-${id}`,name:`CABO-${id}`,geometry:line(a,b,lat),template_id:id===14?null:id,map_color:'#2a91e5'});
const inventory={
  sites:[site],assets:[asset(10,'olt',-38.101),asset(20,'cto',-38.099),asset(21,'cto',-38.097),asset(22,'cto',-38.095),asset(23,'cto',-38.093),asset(24,'cto',-38.09),asset(40,'ont',-38.088)],
  ports:[port(101,10,'pon','out','PON 1'),port(102,10,'pon','out','PON 2'),
    port(201,20,'optical','in','IN'),port(202,20,'optical','out','OUT'),
    port(211,21,'optical','in','IN'),port(212,21,'optical','out','OUT'),
    port(221,22,'optical','in','IN'),port(231,23,'optical','in','IN')],
  fibers:[fiber(301,11,1,'occupied'),fiber(302,11,2,'free'),fiber(303,11,3,'reserved'),fiber(304,11,4,'maintenance'),
    fiber(305,12,1,'occupied'),fiber(306,13,1,'occupied'),fiber(307,13,2,'occupied'),fiber(308,14,1)],
  cables:[cable(11,-38.101,-38.099),cable(12,-38.101,-38.097,-4.503),cable(13,-38.099,-38.093,-4.497),cable(14,-38.093,-38.09,-4.5)],
  links:[edge(1,101,201,301),edge(2,102,211,305),edge(3,201,202,null),edge(4,211,212,null),edge(5,202,221,306),edge(6,212,231,307)],
  customers:[{id:99,code:'ASSINANTE-FICTICIO',name:'Cliente sintético',geometry:point(-38.089)}],
  services:[],ctos:[],backbone:[],equipment_templates:[],cable_templates:[{id:11,strand_count:4},{id:12,strand_count:1},{id:13,strand_count:2}],
};
async function setup(page:Page){
  await page.route('**/api/v1/inventory',r=>r.fulfill({json:inventory}));
  await page.routeWebSocket('**/api/v1/noc/stream',s=>s.close());
  await page.goto('/');
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy','false');
  await page.evaluate(()=> (window as any).__soulMap.jumpTo({center:[-38.096,-4.5],zoom:14}));
}
const read=(page:Page,source:string)=>page.evaluate(async source=>{
  const data=await (window as any).__soulMap.getSource(source)?.getData();return data?.features??[];
},source);

test('utilização das fibras e PONs são alternativas de visualização, sem expor assinantes nem modificar rotas',async({page})=>{
  await setup(page);
  await page.getByRole('switch',{name:'Clientes'}).check();
  await page.getByRole('button',{name:'Mapa de utilização das fibras',exact:true}).click();
  await expect.poll(async()=> (await read(page,'noc-fiber-usage')).length).toBe(4);
  await expect.poll(async()=> (await read(page,'noc-nodes')).some((f:any)=>f.id==='customer:99'||f.id==='asset:40')).toBe(false);
  const features=await read(page,'noc-fiber-usage');
  expect(features.every((f:any)=>f.geometry.type==='LineString')).toBe(true);
  expect(Object.fromEntries(features.map((f:any)=>[f.id,f.properties.state]))).toEqual({11:'maintenance',12:'occupied',13:'occupied',14:'unknown'});
  await page.getByLabel('Estado das fibras').selectOption('free');
  await expect.poll(async()=> (await read(page,'noc-fiber-usage')).map((f:any)=>f.id)).toEqual([11]);
  await page.getByLabel('Estado das fibras').selectOption('all');
  if(process.env.SOUL_VISUAL_SCREENSHOTS)await page.screenshot({path:process.env.SOUL_VISUAL_SCREENSHOTS+'/utilizacao-fibras.png'});
  await page.getByRole('button',{name:'Cores por PON',exact:true}).click();
  await expect.poll(async()=> (await read(page,'noc-fiber-usage')).length).toBe(0);
  await expect.poll(async()=> (await read(page,'noc-pon-colors')).length).toBeGreaterThan(0);
  const colored=await read(page,'noc-pon-colors');
  expect(colored.every((f:any)=>['Point','LineString'].includes(f.geometry.type))).toBe(true);
  expect(JSON.stringify(colored)).not.toContain('ASSINANTE-FICTICIO');
  const states=Object.fromEntries(colored.map((f:any)=>[f.id,f.properties.state]));
  expect(states).toMatchObject({'cable:11':'single','cable:12':'single','cable:13':'mixed','cable:14':'unknown','cto:20':'single','cto:21':'single','cto:24':'unknown'});
  expect(colored.find((f:any)=>f.id==='cable:11').properties.color).not.toBe(colored.find((f:any)=>f.id==='cable:12').properties.color);
  await page.getByLabel('Destacar porta PON').selectOption('101');
  await expect.poll(async()=> (await read(page,'noc-pon-colors')).map((f:any)=>f.id)).not.toContain('cable:12');
  await page.getByLabel('Destacar porta PON').selectOption('');
  if(process.env.SOUL_VISUAL_SCREENSHOTS)await page.screenshot({path:process.env.SOUL_VISUAL_SCREENSHOTS+'/cores-pon.png'});
  await page.getByRole('switch',{name:'CTOs'}).uncheck();
  await expect.poll(async()=> (await read(page,'noc-pon-colors')).filter((f:any)=>f.geometry.type==='Point').length).toBe(0);
  await page.getByRole('button',{name:'Cores por PON',exact:true}).click();
  await expect.poll(async()=> (await read(page,'noc-pon-colors')).length).toBe(0);
  await expect.poll(async()=> (await read(page,'noc-links')).some((f:any)=>f.id==='cable:11'&&f.properties.map_color==='#2a91e5')).toBe(true);
});
