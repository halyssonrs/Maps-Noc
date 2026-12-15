import { expect, test } from '@playwright/test';

test('administrador confirma identidade antes de revogar outra sessão', async ({page})=>{
  test.skip(process.env.SOUL_TEST_AUTH!=='true','Frontend autenticado');
  const now=new Date().toISOString(), id='35efab22-12f1-4a11-822b-46d08b827d2a';
  let verified=false,revoked=false;
  await page.route('**/api/v1/auth/session',r=>r.fulfill({json:{username:'admin-demo',role:'admin'}}));
  await page.route('**/api/v1/auth/mfa/status',r=>r.fulfill({json:{available:true,enrolled:true,required:true}}));
  await page.route('**/api/v1/auth/security',r=>r.fulfill({json:{
    sessions:[{id:'2',username:'admin-demo',role:'admin',created_at:now,expires_at:now,current:true},
      ...(!revoked?[{id,username:'leitor-demo',role:'viewer',created_at:now,expires_at:now,current:false}]:[])],
    next:null,events:[{id:1,happened_at:now,username:null,action:'login',outcome:'401'}]
  }}));
  await page.route('**/api/v1/auth/security/reauth',r=>{
    const body=r.request().postDataJSON();expect(body).toEqual({password:'senha-teste-ficticia',otp:'123456'});
    verified=true;return r.fulfill({json:{verified:true,expires_in:120}});
  });
  await page.route('**/api/v1/auth/security/sessions/*',r=>{
    expect(verified).toBe(true);revoked=true;return r.fulfill({json:{revoked:true}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Segurança'}).click();
  await expect(page.getByRole('heading',{name:'Central de segurança'})).toBeVisible();
  await expect(page.getByText('Sessão atual')).toBeVisible();
  if (process.env.SOUL_SECURITY_SCREENSHOT) await page.screenshot({path:process.env.SOUL_SECURITY_SCREENSHOT,fullPage:true});
  await expect(page.getByText('Entrada · Credenciais/sessão inválidas')).toBeVisible();
  await page.getByRole('button',{name:'Revogar',exact:true}).click();
  await expect(page.getByRole('button',{name:'Confirmar revogação'})).toBeDisabled();
  await page.getByLabel('Senha atual',{exact:true}).fill('senha-teste-ficticia');
  await page.getByLabel('Código 2FA ou recuperação (se configurado)').fill('123456');
  await page.getByRole('button',{name:'Confirmar revogação'}).click();
  await expect(page.getByText('Sessão revogada. O usuário deverá entrar novamente.')).toBeVisible();
  await expect(page.getByText('leitor-demo · Somente leitura')).toHaveCount(0);
  expect(revoked).toBe(true);
});

test('lixeira autenticada verifica senha antes de purga em lote',async({page})=>{
  test.skip(process.env.SOUL_TEST_AUTH!=='true','Frontend autenticado');
  await page.route('**/api/v1/auth/session',r=>r.fulfill({json:{username:'admin-demo',role:'admin'}}));
  let verified=false, removed=false;
  const row={entity:'assets',id:1,code:'SW-TESTE',name:'Switch fictício',deleted_at:'2026-01-01T00:00:00Z'};
  await page.route('**/api/v1/auth/security/reauth',r=>{
    expect(r.request().postDataJSON()).toEqual({password:'senha-ficticia'});
    verified=true;return r.fulfill({json:{verified:true,expires_in:120}});
  });
  await page.route('**/api/v1/inventory/trash**',r=>{
    const path=new URL(r.request().url()).pathname;
    if(path.endsWith('/empty/preview'))return r.fulfill({json:{total:1,eligible:1,blocked:0,token:'fixture',items:[{...row,eligible:true,reasons:[]}]}});
    if(path.endsWith('/empty')){
      expect(verified).toBe(true);removed=true;
      return r.fulfill({json:{removed:1,blocked:0,total:1}});
    }
    return r.fulfill({json:{items:removed?[]:[row]}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Lixeira do inventário',exact:true}).click();
  await page.getByRole('button',{name:'Esvaziar lixeira',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Esvaziar lixeira',exact:true});
  await modal.getByLabel(/Digite ESVAZIAR/).fill('ESVAZIAR');
  const button=modal.getByRole('button',{name:'Excluir todos os elegíveis'});
  await expect(button).toBeDisabled();
  await modal.getByLabel('Senha atual',{exact:true}).fill('senha-ficticia');
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByText('Excluídos definitivamente: 1. Preservados por dependências: 0.')).toBeVisible();
  expect(removed).toBe(true);
});
