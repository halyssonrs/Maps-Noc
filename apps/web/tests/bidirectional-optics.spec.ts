import { expect, test } from '@playwright/test';

test('calculates the selected upstream and records a separate same-endpoint field reading',async({page})=>{
  const asset={id:43,code:'ONU-TESTE-043',name:'ONU fictícia',kind:'ont',geometry:{type:'Point',coordinates:[-46.61,-23.55]}};
  const port={id:81,asset_id:43,label:'FO',kind:'optical',direction:'in'};
  const olt={port_id:12,asset_id:6,code:'OLT-TESTE',label:'PON 2'};
  const onu={port_id:port.id,asset_id:asset.id,code:asset.code,label:port.label};
  let calculations=0,records=0;
  await page.routeWebSocket('**/api/v1/noc/stream',socket=>socket.close());
  await page.route('**/api/v1/monitoring/status',route=>route.fulfill({status:503,json:{}}));
  await page.route('**/api/v1/inventory',route=>route.fulfill({json:{
    sites:[],assets:[asset],ports:[port],fibers:[],cables:[],links:[],services:[],
    customers:[],ctos:[],backbone:[],equipment_templates:[],cable_templates:[],
  }}));
  await page.route('**/api/v1/optical-sandbox/bidirectional/calculate',route=>{
    calculations++;
    const data=route.request().postDataJSON();
    expect(data).toMatchObject({onu_port_id:81,technology:'XGS-PON',direction:'upstream',wavelength_nm:1270});
    const calibrated=data.losses.length===1;
    const body = {
      status:calibrated?'estimated':'incomplete',
      reason:calibrated?null:'Falta informar o TX ou uma ou mais perdas para este comprimento de onda.',
      technology:data.technology,direction:data.direction,wavelength_nm:data.wavelength_nm,transmitter:onu,receiver:olt,
      components:[{edge_id:9,label:'Splitter de teste 90/10 · OUT-2',kind:'split',meters:null,coefficient_db_km:null,
        loss_db:calibrated?14:null,source:calibrated?'perda_informada_para_sentido_e_lambda':'splitter_sem_perda_especifica',start:onu,end:olt}],
      path_hash:'fixture',budget_token:'0'.repeat(64), distance_m:3200, loss_db:calibrated?14:null,tx_source:'cadastro',tx_dbm:2,
      rx_dbm:calibrated?-12:null,margin_db:calibrated?14:null,sensitivity_dbm:-28,max_rx_dbm:-6,
      overload_margin_db:calibrated?6:null,measurements:[],
    };
    return route.fulfill({json:body});
  });
  await page.route('**/api/v1/optical-sandbox/bidirectional/measurements',route=>{
    records++;
    const data=route.request().postDataJSON();
    expect(data.budget).toMatchObject({direction:'upstream',wavelength_nm:1270,losses:[{edge_id:9,loss_db:14}]});
    expect(data).toMatchObject({budget_token:'0'.repeat(64),field_rx_dbm:-14,field_tx_dbm:1.5,method:'pon_meter'});
    return route.fulfill({status:201,json:{id:25,measurements:[
      {id:25,field_rx_dbm:-14,field_tx_dbm:1.5,estimated_rx_dbm:-12.5,method:'pon_meter',measured_at:data.measured_at,
        recorded_at:data.measured_at,observed_loss_db:15.5,recorded_difference_db:-1.5,current_difference_db:-2},
    ]}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Engenharia',exact:true}).click();
  await page.getByRole('button',{name:'Orçamento bidirecional'}).click();
  const panel=page.getByRole('region',{name:'Orçamento óptico bidirecional'});
  await panel.getByLabel('Entrada óptica da ONU').selectOption('81');
  await panel.getByLabel('Tecnologia',{exact:true}).selectOption('XGS-PON');
  await panel.getByLabel('Sentido',{exact:true}).selectOption('upstream');
  await expect(panel.getByText(/1270 nm nominal/)).toBeVisible();
  await panel.getByRole('button',{name:'Calcular orçamento'}).click();
  await expect(panel.getByText('Falta informar o TX ou uma ou mais perdas para este comprimento de onda.')).toBeVisible();
  await panel.getByLabel('Perda informada (dB) neste sentido e λ').fill('14');
  await expect(panel.getByRole('button',{name:'Registrar medição'})).toBeDisabled();
  await panel.getByRole('button',{name:'Calcular orçamento'}).click();
  const result=page.getByRole('region',{name:'Resultado do orçamento'});
  await expect(result).toContainText('RX estimado · OLT-TESTE · PON 2');
  await expect(result).toContainText('-12,00 dBm');
  await result.getByLabel('RX medido (dBm)',{exact:true}).fill('-14');
  await result.getByLabel('TX medido na outra ponta (dBm; opcional)').fill('1.5');
  await result.getByRole('button',{name:/Usar agora/}).click();
  await result.getByRole('button',{name:'Registrar medição'}).click();
  await expect(panel.getByRole('status')).toContainText('Medição de campo #25 registrada.');
  await expect(result).toContainText('15,50 dB');
  await expect(result).toContainText('diferença no registro: -1,50 dB');
  await expect(result).toContainText('Medido menos cenário atual: -2,00 dB');
  expect(calculations).toBe(2);
  expect(records).toBe(1);
  if (process.env.SOUL_BIDIR_SCREENSHOT) await result.screenshot({path:process.env.SOUL_BIDIR_SCREENSHOT});
});
