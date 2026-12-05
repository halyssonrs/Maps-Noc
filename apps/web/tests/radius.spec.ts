import { expect, test } from '@playwright/test';

test('consulta sessões e diferencia lacunas de indisponibilidade da fonte', async ({ page }) => {
  let down = false;
  await page.route('**/api/v1/radius/sessions', route => {
    if (down) return route.fulfill({ status: 503 });
    const { username, active } = route.request().postDataJSON();
    const started = '2026-01-01T10:00:00Z';
    return route.fulfill({ json: { source: 'demo', observed_at: started, has_more: false,
      sessions: username === 'ausente' ? [] : [{ id: 'demo', username: 'demo@example.test', nas: 'NAS-DEMO',
        started, stopped: active ? null : started, seconds: 0, last_seen: started, state: active ? 'active' : 'closed' }] } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'RADIUS', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'RADIUS Accounting' });
  await expect(panel.getByText('Ativa', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Histórico de disponibilidade' }).click();
  await expect(panel.getByText('Encerrada')).toBeVisible();
  await panel.getByLabel('Username do assinante').fill('ausente');
  await panel.getByRole('button', { name: 'Consultar' }).click();
  await expect(panel.getByRole('status')).toContainText('Nenhuma sessão');
  down = true;
  await panel.getByRole('button', { name: 'Consultar' }).click();
  await expect(panel.getByRole('alert')).toContainText('indisponível');
});
