import {expect,test} from '@playwright/test';

test('esvaziar lixeira exige prévia e confirmação textual e preserva bloqueados',async({page})=>{
  let applies=0;
  const rows=[{entity:'assets',id:1,code:'SW-TESTE',name:'Switch fictício',deleted_at:'2026-01-01T00:00:00Z'},
              {entity:'sites',id:2,code:'POP-PROTEGIDO',name:'POP de teste',deleted_at:'2026-01-01T00:00:00Z'}];
  await page.route('**/api/v1/inventory/trash**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/empty/preview'))return route.fulfill({json:{total:2,eligible:1,blocked:1,token:'fixture',items:[
      {...rows[0],eligible:true,reasons:[]},{...rows[1],eligible:false,reasons:['Equipamento ativo']}]}});
    if(path.endsWith('/empty')){
      applies++;
      expect(route.request().postDataJSON()).toEqual({token:'fixture',confirmation:'ESVAZIAR'});
      return route.fulfill({json:{removed:1,blocked:1,total:2}});
    }
    return route.fulfill({json:{items:applies?[rows[1]]:rows}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Lixeira do inventário',exact:true}).click();
  await page.getByRole('button',{name:'Esvaziar lixeira',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Esvaziar lixeira',exact:true});
  await expect(modal).toContainText('1 excluíveis · 1 protegidos');
  await expect(modal).toContainText('Equipamento ativo');
  const btn=modal.getByRole('button',{name:'Excluir todos os elegíveis'});
  await expect(btn).toBeDisabled();
  await modal.getByLabel(/Digite ESVAZIAR/).fill('ESVAZIAR');
  await expect(btn).toBeEnabled();
  await btn.click();
  await expect(page.getByText('Excluídos definitivamente: 1. Preservados por dependências: 1.')).toBeVisible();
  expect(applies).toBe(1);
});
