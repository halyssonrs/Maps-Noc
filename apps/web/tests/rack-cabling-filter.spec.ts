import {expect,test} from '@playwright/test';
const coord=[-46.64,-23.55];
const rec={site_id:1,name:'',notes:'',geometry:{type:'Point',coordinates:coord},mount_id:2,slot_count:null,capacity:null,template_id:null};
const cableSpec=(mode:string,form:string,a:string,z:string)=>({medium:'optical',mode,form,a,z,speed:null});
const portSpec=(mode:string,form:string,connector:string,speed:number)=>({medium:'optical',mode,form,connector,speed,module:true,issue:null});
const port=(id:number,asset_id:number,label:string,cabling:any,code:string)=>({id,asset_id,label,kind:'optical',direction:'out',module_profile_code:code,cabling});
const model=(id:number,name:string,cabling:any)=>({id,kind:'patch_cord',name,ports:[{kind:'optical'},{kind:'optical'}],cabling});
test('seleciona portas antes do cordão e filtra por módulo e duas pontas',async({page})=>{
  const inventory={
    sites:[{...rec,id:1,code:'POP-COMPAT',name:'POP sintético'}],
    assets:[{...rec,id:2,kind:'rack',code:'RK-COMPAT',mount_id:null,capacity:6,slot_count:6},
      {...rec,id:3,kind:'switch',code:'SW-A',slot:5},{...rec,id:4,kind:'switch',code:'SW-B',slot:3},{...rec,id:5,kind:'switch',code:'SW-C',slot:1}],
    ports:[port(31,3,'QSFP LR4',portSpec('OS2','DUPLEX','LC-UPC',100),'ETH-QSFP28-LR4'),
      port(41,4,'QSFP ZR4',portSpec('OS2','DUPLEX','LC-UPC',100),'ETH-QSFP28-ZR4'),
      port(51,5,'QSFP SR4',portSpec('MMF','MPO','MPO-UPC',100),'ETH-QSFP28-SR4'),
      ...[3,4].map(id=>({id:id*10+2,asset_id:id,label:'RJ45 10G',kind:'ethernet',direction:'out',cabling:{medium:'ethernet',speed:10,mode:null,form:null,connector:null,module:false,issue:null}}))],
    links:[],cables:[],fibers:[],customers:[],services:[],ctos:[],backbone:[],cable_templates:[],
    equipment_templates:[model(101,'OS2 Duplex LC-UPC',cableSpec('OS2','DUPLEX','LC-UPC','LC-UPC')),
      model(102,'OS2 Simplex LC-UPC',cableSpec('OS2','SIMPLEX','LC-UPC','LC-UPC')),
      model(103,'OM4 MPO 12F tipo B',cableSpec('OM4','MPO-12F-TIPO-B','MPO-UPC','MPO-UPC')),
      model(104,'OS2 Duplex LC-APC',cableSpec('OS2','DUPLEX','LC-APC','LC-APC')),
      ...[1,5,10].map((speed,i)=>({id:201+i,kind:'patch_cord',name:['Cat5e','Cat6','Cat6A'][i],ports:[{kind:'ethernet'},{kind:'ethernet'}],cabling:{medium:'ethernet',speed,mode:null,form:null,a:null,z:null}}))],
  };
  await page.route('**/api/v1/inventory',r=>r.fulfill({json:inventory}));
  let writes=0;
  await page.route('**/api/v1/inventory/rack-links',r=>{
    writes++;expect(r.request().postDataJSON()).toMatchObject(writes===1?{upstream_port_id:31,downstream_port_id:41,cord_template_id:101}:{upstream_port_id:32,downstream_port_id:42,cord_template_id:203});
    return r.fulfill({status:201,json:{id:99}});
  });
  await page.routeWebSocket('**/api/v1/noc/stream',s=>s.close());
  await page.goto('/');
  await page.getByRole('textbox',{name:'Buscar endereço ou ativo'}).fill('POP-COMPAT');
  await page.getByRole('button',{name:/^POP-COMPAT/}).click();
  await page.getByRole('button',{name:'Abrir ambiente do POP'}).click();
  await page.getByRole('button',{name:'Cabeamento',exact:true}).click();
  const board=page.getByRole('region',{name:'Editor de cabeamento do rack'});
  await board.getByRole('button',{name:'SW-A · QSFP LR4 · sem vínculo'}).click();
  await expect(board.getByLabel('Modelo do cordão').locator('option')).toHaveText(['Selecione no catálogo','OS2 Duplex LC-UPC']);
  await board.getByRole('button',{name:'SW-C · QSFP SR4 · sem vínculo'}).click();
  await expect(board.getByRole('alert')).toContainText('não é compatível');
  await board.getByRole('button',{name:'SW-B · QSFP ZR4 · sem vínculo'}).click();
  await expect(board.getByRole('button',{name:'Confirmar ligação'})).toBeDisabled();
  await board.getByLabel('Modelo do cordão').selectOption('101');
  await expect(board.locator('path[data-wire-draft]')).toBeVisible();
  if(process.env.SOUL_VISUAL_SCREENSHOTS)await board.screenshot({path:process.env.SOUL_VISUAL_SCREENSHOTS+'/compatibilidade-cabos.png'});
  await board.getByRole('button',{name:'Confirmar ligação'}).click();
  await expect.poll(()=>writes).toBe(1);
  await board.getByLabel('Tipo de cabo').selectOption('ethernet');
  await board.getByRole('button',{name:'SW-A · RJ45 10G · sem vínculo'}).click();
  await board.getByRole('button',{name:'SW-B · RJ45 10G · sem vínculo'}).click();
  await expect(board.getByLabel('Modelo do cordão').locator('option')).toHaveText(['Selecione no catálogo','Cat6A']);
  await board.getByLabel('Modelo do cordão').selectOption('203');
  await board.getByRole('button',{name:'Confirmar ligação'}).click();
  await expect.poll(()=>writes).toBe(2);
});
