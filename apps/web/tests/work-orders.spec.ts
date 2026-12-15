import { expect, test } from '@playwright/test';

test('atribui equipe, registra medição e conclui ordem sem recuperar o incidente', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  const api = '/api/v1/noc/work-orders';
  const now = '2026-12-01T13:00:00Z';
  const order = {
    id: 1, incident_id: 321, title: 'Rompimento de teste', team: '', status: 'new',
    revision: 1, created_at: now, updated_at: now, acknowledged_at: null as string | null,
    started_at: null as string | null, closed_at: null as string | null, telemetry_resolved_at: null,
    olt_label: 'OLT fictícia', pon_label: 'PON 1', site_code: 'POP-T', area: 'Área de teste',
  };
  let created = false;
  let measured = false;
  await page.route('**' + api + '**', async route => {
    const path = new URL(route.request().url()).pathname;
    const verb = route.request().method();
    if (verb === 'GET') {
      if (path === api) return route.fulfill({ json: { rows: created ? [order] : [], next_before: null } });
      return route.fulfill({ json: { order, events: measured ? [{
        id: 4, kind: 'measurement', happened_at: now, note: 'Medição de teste',
        measured_dbm: -19, wavelength_nm: 1490, has_photo: false, actor: 'operador-teste',
      }] : [], next_before: null } });
    }
    const body = route.request().postDataJSON();
    if (path === api) {
      expect(body.incident_id).toBe(321);
      created = true;
      return route.fulfill({ status: 201, json: order });
    }
    expect(body.revision).toBe(order.revision);
    order.revision += 1;
    if (path.endsWith('/assign')) order.team = body.team;
    if (path.endsWith('/transition')) {
      order.status = body.status;
      if (body.status === 'acknowledged') order.acknowledged_at = now;
      if (body.status === 'in_progress') order.started_at = now;
      if (body.status === 'resolved') {
        order.closed_at = now;
        expect(body.confirmed).toBe(true);
        expect(body.note).toBe('Reparo confirmado no campo');
      }
    }
    if (path.endsWith('/evidence')) {
      expect(body.measured_dbm).toBe(-19);
      expect(body.wavelength_nm).toBe(1490);
      measured = true;
    }
    return route.fulfill({ json: order });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Painel NOC', exact: true }).click();
  await page.getByRole('button', { name: 'Ordens de serviço', exact: true }).click();
  const area = page.getByRole('region', { name: 'Ordens de serviço' });
  await area.getByRole('button', { name: 'Nova ordem' }).click();
  await area.getByLabel('ID do incidente real').fill('321');
  await area.getByLabel('Título').fill(order.title);
  await area.getByRole('button', { name: 'Criar ordem' }).click();
  const detail = area.getByRole('article', { name: 'Detalhes da ordem 1' });
  await expect(detail).toContainText('Incidente #321: sem recuperação registrada');
  await detail.getByLabel('Atribuir equipe').fill('Equipe fictícia');
  await detail.getByRole('button', { name: 'Salvar equipe' }).click();
  await expect(detail).toContainText('Equipe: Equipe fictícia');
  await detail.getByRole('button', { name: 'Reconhecer', exact: true }).click();
  await detail.getByRole('button', { name: 'Confirmar etapa' }).click();
  await detail.getByRole('button', { name: 'Iniciar atendimento' }).click();
  await detail.getByRole('button', { name: 'Confirmar etapa' }).click();
  await expect(detail).toContainText('Em atendimento');
  await detail.getByLabel('Tipo de evidência').selectOption('measurement');
  await detail.getByLabel('Descrição da evidência').fill('Medição de teste');
  await detail.getByLabel('Potência (dBm)').fill('-19');
  await detail.getByLabel('Comprimento de onda (nm)').selectOption('1490');
  await detail.getByRole('button', { name: 'Registrar evidência' }).click();
  await expect(detail).toContainText('-19 dBm · 1490 nm');
  await detail.getByRole('button', { name: 'Concluir ordem' }).click();
  await detail.getByLabel('Solução ou motivo').fill('Reparo confirmado no campo');
  await detail.getByLabel('Confirmo o encerramento desta ordem').check();
  await detail.getByRole('button', { name: 'Confirmar etapa' }).click();
  await expect(detail).toContainText('Concluída');
  await expect(detail).toContainText('Incidente #321: sem recuperação registrada');
  await expect(detail.getByRole('button', { name: 'Concluir ordem' })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('ordens-mobile.png') });
  expect(await area.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(390);
});
