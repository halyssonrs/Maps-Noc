import { expect, test } from '@playwright/test';

test('mapeia um campo, inspeciona a prévia no mapa e desfaz o lote', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');
  const code = `CABO-GG-${Date.now()}`;
  const pole = code.replace('CABO', 'POSTE');
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  await page.getByRole('button', { name: 'Migração', exact: true }).click();
  const assistant = page.getByRole('region', { name: 'Assistente de migração GeoGrid' });
  await assistant.getByLabel('Arquivo KML ou KMZ').setInputFiles({
    name: 'geogrid-ficticio.kml', mimeType: 'application/vnd.google-earth.kml+xml', buffer: Buffer.from(`
      <kml xmlns="http://www.opengis.net/kml/2.2"><Document>
        <Placemark><name>${pole}</name><Point><coordinates>-46.61,-23.55</coordinates></Point></Placemark>
        <Placemark><name>${code}</name><ExtendedData><Data name="Ponta A"><value>${pole}</value></Data></ExtendedData>
          <LineString><coordinates>-46.61,-23.55 -46.60,-23.55</coordinates></LineString></Placemark>
        <Placemark><name>CTO-SEM-POSTE</name><Point><coordinates>-46.60,-23.55</coordinates></Point></Placemark>
      </Document></kml>`),
  });
  const submitPreview = assistant.getByRole('button', { name: 'Gerar prévia' });
  await submitPreview.click();
  await assistant.getByText('Mapear campos do arquivo').click();
  await assistant.getByRole('combobox', { name: 'Origem do cabo', exact: true }).selectOption({ label: 'Ponta A' });
  await expect(assistant.getByRole('button', { name: 'Importar 2 aptos' })).toHaveCount(0);
  await submitPreview.click();
  await expect(assistant.getByText(`Origem ${pole} · Destino —`)).toBeVisible();
  await assistant.getByRole('button', { name: 'Ver prévia no mapa' }).click();
  await expect(page.getByTestId('map-canvas')).toHaveAttribute('aria-busy', 'false');
  await expect.poll(() => page.evaluate(async () => {
    const map = (window as any).__soulMap;
    const source = await map?.getSource('noc-imports')?.getData();
    return source?.features?.map((feature: any) => feature.properties.preview_status).sort();
  })).toEqual(['ready', 'ready', 'rejected']);
  await page.getByRole('button', { name: 'Voltar ao assistente' }).click();
  await assistant.getByRole('button', { name: 'Importar 2 aptos' }).click();
  const report = assistant.getByRole('region', { name: 'Relatório da importação' });
  await expect(report).toContainText('2 importados · 0 duplicados · 1 rejeitados');
  const [download] = await Promise.all([page.waitForEvent('download'), report.getByRole('button', { name: 'Baixar relatório' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^importacao-geogrid-\d+\.json$/);
  await report.getByRole('button', { name: 'Desfazer lote' }).click();
  await report.getByRole('button', { name: 'Confirmar reversão' }).click();
  await expect(report.getByRole('status')).toContainText('Importação desfeita.');
  const current = await (await page.request.get('/api/v1/inventory')).json();
  expect(current.cables.some((row: { code: string }) => row.code === code)).toBe(false);
});
