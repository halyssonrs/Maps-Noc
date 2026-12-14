import { expect, test } from '@playwright/test';

test('camada preventiva exibe apenas CTOs elegíveis no mapa e remove amostras vencidas', async ({ page }) => {
  let requestCount = 0;
  const features = [18, 99].map(id => ({
    type:'Feature', id, geometry:{type:'Point',coordinates:[-46.61,-23.55]},
    properties:{cto_id:id,code:`CTO-FICTICIA-${id}`,affected_onus:2,mode:'demo'},
  }));
  await page.route('**/api/v1/inventory', route => route.fulfill({json:{
    sites:[],assets:[{id:18, code:'CTO-FICTICIA-18',name:'CTO teste',kind:'cto',geometry:features[0].geometry}],
    ports:[],fibers:[],cables:[],links:[],services:[],customers:[],ctos:[],backbone:[],equipment_templates:[],cable_templates:[],
  }}));
  await page.routeWebSocket('**/api/v1/noc/stream', socket=>socket.close());
  await page.route('**/api/v1/monitoring/preventive?**', route=>{
    requestCount++;
    const params=new URL(route.request().url()).searchParams;
    expect(params.get('map_only')).toBe('true');
    const fresh=params.get('days')==='7';
    return route.fulfill({json:{
      mode:'demo',fresh,expires_at:Date.now()/1000+30,days:Number(params.get('days')),
      geojson:{type:'FeatureCollection',features:fresh ? features : []},onus:[],states:[],series:[],pon_power:[],truncated:false,
    }});
  });
  await page.goto('/');
  expect(requestCount).toBe(0);
  await page.getByRole('button',{name:'Prevenção óptica',exact:true}).click();
  const panel=page.getByText('Marcadores roxos indicam degradação observada', {exact:false}).locator('..');
  await expect(panel.getByText('DEMONSTRAÇÃO')).toBeVisible();
  await panel.getByRole('button',{name:'Mostrar destaques preventivos'}).click();
  await expect(page.getByText('1 CTO(s) com degradação no recorte atual')).toBeVisible();
  await expect.poll(() => page.evaluate(async () =>
    (await (window as any).__soulMap.getSource('noc-preventive-cto').getData()).features.map((f:any)=>f.id))).toEqual([18]);
  if (process.env.SOUL_PREVENTIVE_SCREENSHOT) await page.screenshot({path:process.env.SOUL_PREVENTIVE_SCREENSHOT});
  await panel.getByLabel('Período').selectOption('14');
  await expect(panel).toContainText('Sem coleta recente válida. Destaques desativados.');
  await expect.poll(() => page.evaluate(() =>
    (window as any).__soulMap.getLayoutProperty('noc-preventive-cto','visibility'))).toBe('none');
});
