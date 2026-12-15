import { expect, test } from '@playwright/test';

test('central de incidentes encaminha incidente real para a ordem de serviço sem criar ordem da demonstração', async ({page})=>{
  const incident={id:77,olt_id:1,pon_id:2,opened_at:1767268800,resolved_at:null,mode:'live',affected_onus:2,olt:'OLT-TESTE',pon:'PON 1',ctos:[],confidence:'none',candidates:[],telegram:{opening:null,recovery:null}};
  let requested:string|null=null;
  await page.route('**/api/v1/noc/incidents/history?*',r=>r.fulfill({json:{mode:'live',incidents:[incident,{...incident,id:78,mode:'demo'}],next_before:null}}));
  await page.route('**/api/v1/noc/work-orders?*',r=>{
    requested=new URL(r.request().url()).searchParams.get('incident_id');
    return r.fulfill({json:{rows:[],next_before:null}});
  });
  await page.route('**/api/v1/noc/work-orders',r=>r.fulfill({json:{rows:[],next_before:null}}));
  await page.goto('/');
  await page.getByRole('button',{name:'Painel NOC'}).click();
  await page.getByRole('button',{name:'Central de incidentes',exact:true}).click();
  const history=page.getByRole('region',{name:'Central de incidentes'});
  const live=history.getByRole('article').filter({hasText:'#77'});
  const demo=history.getByRole('article').filter({hasText:'#78'});
  await expect(demo.getByRole('button',{name:'Ordem de serviço deste incidente'})).toHaveCount(0);
  await live.getByRole('button',{name:'Ordem de serviço deste incidente'}).click();
  const orders=page.getByRole('region',{name:'Ordens de serviço'});
  await expect(orders).toBeVisible();
  await expect(orders.getByText('Incidente #77',{exact:true})).toBeVisible();
  await expect.poll(()=>requested).toBe('77');
  await expect(orders.getByLabel('Título')).toHaveValue('Atendimento do incidente #77');
  await orders.getByRole('button',{name:'Ver todas as ordens'}).click();
  await expect(orders.getByText('Incidente #77',{exact:true})).toHaveCount(0);
});
