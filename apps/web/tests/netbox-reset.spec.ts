import {expect,test} from '@playwright/test';

test('limpeza escopada exige prévia e confirmação, preserva itens manuais',async({page},testInfo)=>{
  let applies=0; let requested:number[]=[];
  const item={type:'device',netbox_id:11,local_id:22,title:'Switch importado fictício',action:'archive',reason:'Enviar à lixeira'};
  const plan={site_ids:[1],token:'fixture-token',changes:2,counts:{archive:1,unlink:1,preserve:1},items:[
    item,{...item,type:'interface',netbox_id:12,title:'Porta órfã',action:'unlink'},
    {...item,netbox_id:13,title:'Switch manual',action:'preserve',reason:'Cadastro manual preservado'},
  ]};
  await page.route('**/api/v1/netbox/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/reset/sites')) return route.fulfill({json:{items:[{id:1,name:'POP de teste',state:'active'},{id:2,name:'POP arquivado',state:'archived'}]}});
    if(path.endsWith('/reset/preview')){
      requested=route.request().postDataJSON().site_ids;
      return route.fulfill({json:plan});
    }
    if(path.endsWith('/reset/apply')){
      applies++;
      expect(route.request().postDataJSON()).toEqual({site_ids:[1],token:'fixture-token',confirmation:'LIMPAR'});
      return route.fulfill({json:{counts:plan.counts,changes:2,site_ids:[1]}});
    }
    if(path.endsWith('/sites'))return route.fulfill({json:{items:[]}});
    return route.fulfill({json:{}});
  });
  await page.setViewportSize({width:435,height:900});
  await page.goto('/');
  await page.getByRole('button',{name:'NetBox',exact:true}).click();
  await page.getByRole('button',{name:'Limpar importação'}).click();
  const panel=page.getByRole('region',{name:'Limpar importação NetBox'});
  const preview=panel.getByRole('button',{name:'Gerar prévia de limpeza'});
  await expect(preview).toBeDisabled();
  await panel.getByLabel('POP de teste').check();
  await preview.click();
  expect(requested).toEqual([1]);
  await expect(panel.getByText('Lixeira: 1')).toBeVisible();
  await expect(panel.getByText('Switch manual')).toBeVisible();
  const confirm=panel.getByRole('button',{name:'Confirmar limpeza local'});
  await expect(confirm).toBeDisabled();
  await panel.getByLabel(/digite LIMPAR/).fill('LIMPAR');
  await expect(confirm).toBeEnabled();
  await panel.getByLabel('POP arquivado').check();
  await expect(confirm).toHaveCount(0);
  await panel.getByLabel('POP arquivado').uncheck();
  await preview.click();
  await panel.getByLabel(/digite LIMPAR/).fill('LIMPAR');
  await panel.screenshot({path:testInfo.outputPath('limpeza-previa.png')});
  await confirm.click();
  await expect(panel.getByText('Limpeza concluída:',{exact:false})).toBeVisible();
  expect(applies).toBe(1);
});
