import { expect,test } from '@playwright/test';
test('qualidade óptica: cores por margem real, cobertura parcial, desconhecido e expiração',async({page})=>{
  const assets=[18,19,20,21,22,23].map((id,i)=>({id,kind:'cto',code:'CTO-'+id,name:'CTO teste',geometry:{type:'Point',coordinates:[-46.61+i*.006,-23.55]}}));
  await page.route('**/api/v1/inventory',route=>route.fulfill({json:{
    sites:[],assets,ports:[],fibers:[],cables:[],links:[],services:[],customers:[],ctos:[],backbone:[],equipment_templates:[],cable_templates:[],
  }}));
  await page.routeWebSocket('**/api/v1/noc/stream',socket=>socket.close());
  let calls=0;
  await page.route('**/api/v1/monitoring/preventive/optical-quality',route=>{
    calls++;
    const now=Date.now()/1000;
    const base={registered:2,measured:2,assessed:2,critical:0,warning:0,worst_rx:-20,worst_margin:5,oldest_at:now-10,expires_at:now+15};
    return route.fulfill({json:{fresh:true,expires_at:now+3,truncated:false,ctos:[
      {...base,cto_id:18},{...base,cto_id:19,warning:1,worst_rx:-24,worst_margin:1},
      {...base,cto_id:20,critical:1,worst_rx:-28,worst_margin:-3},
      {...base,cto_id:21,measured:1,assessed:1},
      {...base,cto_id:22,assessed:0,worst_margin:null},{...base,cto_id:999}
    ]}});
  });
  await page.goto('/');
  expect(calls).toBe(0);
  await page.getByRole('button',{name:'Mapa de calor óptico',exact:true}).click();
  const panel=page.getByLabel('Qualidade óptica das CTOs');
  await expect(panel).toBeVisible();
  const qualities=()=>page.evaluate(async()=> (await (window as any).__soulMap.getSource('noc-optical-quality').getData()).features.map((f:any)=>[f.id,f.properties.quality]));
  await expect.poll(qualities).toEqual([[18,'healthy'],[19,'warning'],[20,'critical'],[21,'warning'],[22,'unknown'],[23,'unknown']]);
  await expect(page.getByLabel('Legenda de qualidade óptica')).toBeVisible();
  await panel.getByText('Inspecionar CTOs').click();
  await expect(panel).toContainText('RX mínimo -28 dBm');
  if(process.env.SOUL_VISUAL_SCREENSHOTS) await page.screenshot({path:process.env.SOUL_VISUAL_SCREENSHOTS+'/qualidade-optica.png'});
  await expect.poll(qualities,{timeout:6000}).toEqual(assets.map(a=>[a.id,'unknown']));
  await page.getByRole('button',{name:'Mapa de calor óptico',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=> (window as any).__soulMap.getLayoutProperty('noc-optical-quality','visibility'))).toBe('none');
});
