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
  await assistant.getByLabel('Perfil de importação').selectOption('manual');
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

test('perfil Maps NOC padroniza códigos, cores e pendências sem mapear campos', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');
  const tag = Date.now();
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  await page.getByRole('button', { name: 'Migração', exact: true }).click();
  const assistant = page.getByRole('region', { name: 'Assistente de migração GeoGrid' });
  await expect(assistant.getByLabel('Perfil de importação')).toHaveValue('maps_noc');
  await expect(assistant.getByLabel('Importar CTOs sem poste como pendentes')).toBeChecked();
  await assistant.getByLabel('Criar ou vincular postes para CTOs e caixas de emenda automaticamente').uncheck();
  await assistant.getByLabel('Arquivo KML ou KMZ').setInputFiles({
    name: 'rede-ficticia.kml', mimeType: 'application/vnd.google-earth.kml+xml',
    buffer: Buffer.from(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Folder><name>Postes</name><Placemark id="p1"><name>Poste ${tag}</name>
        <Point><coordinates>-46.61,-23.55</coordinates></Point></Placemark></Folder>
      <Placemark><name>CTO-${tag}</name><ExtendedData><Data name="idPoste"><value>#p1</value></Data></ExtendedData>
        <Point><coordinates>-46.61,-23.55</coordinates></Point></Placemark>
      <Placemark><name>CTO-PENDENTE-${tag}</name><Point><coordinates>-46.60,-23.55</coordinates></Point></Placemark>
      <Placemark><name>CABO 12FO ${tag}</name><LineString><coordinates>-46.61,-23.55 -46.60,-23.55</coordinates></LineString></Placemark>
      </Document></kml>`),
  });
  await assistant.getByRole('button', { name: 'Gerar prévia' }).click();
  const preview = assistant.getByRole('region', { name: 'Resultado da prévia' });
  await expect(preview.getByText(/POSTE-KMZ-\d+/)).toBeVisible();
  await expect(preview).toContainText('Catálogo 01');
  await expect(preview).toContainText('Catálogo 02');
  await expect(preview).toContainText('12 FO · Verde (automática)');
  await expect(preview).toContainText('Origem e/ou destino não informados');
  await expect(preview).toContainText('Aguardando confirmação do poste físico');
  if (process.env.SOUL_KMZ_SCREENSHOT) {
    await preview.getByText('Catálogo 01', { exact: false }).scrollIntoViewIfNeeded();
    await page.screenshot({path: process.env.SOUL_KMZ_SCREENSHOT});
  }
  await preview.getByRole('button', { name: 'Importar 3 aptos e 1 pendente' }).click();
  const report = assistant.getByRole('region', { name: 'Relatório da importação' });
  await expect(report).toContainText('3 importados');
  const snapshot = await (await page.request.get('/api/v1/inventory')).json();
  const pole = snapshot.assets.find((a: any) => a.name === `Poste ${tag}`);
  const cto = snapshot.assets.find((a: any) => a.code === `CTO-${tag}`);
  const cable = snapshot.cables.find((a: any) => a.code === `CABO 12FO ${tag}`);
  expect(pole.catalog_code).toBe('01');
  expect(cto.mount_id).toBe(pole.id);
  expect(snapshot.fibers.filter((f: any) => f.cable_id === cable.id)).toHaveLength(12);
  await expect.poll(() => page.evaluate(async (code) => {
    const features = (await (window as any).__soulMap.getSource('noc-links').getData()).features;
    return features.find((f: any) => f.properties.name === code)?.properties.map_color;
  }, cable.code)).toBe('#22c55e');
  await report.getByRole('button', { name: 'Desfazer lote' }).click();
  await report.getByRole('button', { name: 'Confirmar reversão' }).click();
  await expect(report.getByRole('status')).toContainText('Importação desfeita.');
});

test('gera poste em CTO e CEO sem duplicar a coordenada e mantém os ícones separados', async ({ page }) => {
  test.skip(process.env.SOUL_TEST_INVENTORY !== '1', 'Requer API e banco descartável.');
  const tag = Date.now();
  await page.routeWebSocket('**/api/v1/noc/stream', socket => socket.close());
  await page.goto('/');
  await page.getByRole('button', { name: 'Inventário', exact: true }).click();
  await page.getByRole('button', { name: 'Migração', exact: true }).click();
  const assistant = page.getByRole('region', { name: 'Assistente de migração GeoGrid' });
  await expect(assistant.getByLabel('Criar ou vincular postes para CTOs e caixas de emenda automaticamente')).toBeChecked();
  await assistant.getByLabel('Arquivo KML ou KMZ').setInputFiles({
    name: 'suportes-ficticios.kml', mimeType: 'application/vnd.google-earth.kml+xml',
    buffer: Buffer.from(`<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>CTO-${tag}</name><Point><coordinates>-46.613,-23.551</coordinates></Point></Placemark>
      <Placemark><name>CEO-${tag}</name><Point><coordinates>-46.613,-23.551</coordinates></Point></Placemark>
      <Placemark><name>CTO-OUTRA-${tag}</name><Point><coordinates>-46.615,-23.551</coordinates></Point></Placemark>
      </Document></kml>`),
  });
  await assistant.getByRole('button', { name: 'Gerar prévia' }).click();
  const preview = assistant.getByRole('region', { name: 'Resultado da prévia' });
  await expect(preview).toContainText('2 poste(s) a criar automaticamente');
  await expect(preview).toContainText('gerado automaticamente (conferir em campo)');
  if (process.env.SOUL_SUPPORT_SCREENSHOT) {
    await preview.getByText('2 poste(s) a criar automaticamente').scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.SOUL_SUPPORT_SCREENSHOT });
  }
  await preview.getByRole('button', { name: 'Importar 5 aptos' }).click();
  const report = assistant.getByRole('region', { name: 'Relatório da importação' });
  await expect(report).toContainText('5 importados');
  const snapshot = await (await page.request.get('/api/v1/inventory')).json();
  const cto = snapshot.assets.find((a: any) => a.code === `CTO-${tag}`);
  const ceo = snapshot.assets.find((a: any) => a.code === `CEO-${tag}`);
  const other = snapshot.assets.find((a: any) => a.code === `CTO-OUTRA-${tag}`);
  const pole = snapshot.assets.find((a: any) => a.id === cto.mount_id);
  expect(cto.mount_id).toBe(ceo.mount_id);
  expect(other.mount_id).not.toBe(pole.id);
  expect(pole.catalog_code).toBe('01');
  expect(pole.geometry).toEqual(cto.geometry);
  await page.getByLabel('Agrupar marcadores').uncheck();
  await expect.poll(() => page.evaluate(async (ids) => {
    const source = (window as any).__soulMap.getSource('noc-nodes');
    const features = (await source.getData()).features;
    return ids.map(id => features.find((f: any) => f.properties.asset_id === id)?.properties.marker_offset ?? null);
  }, [pole.id, ceo.id])).toEqual(['left', 'right']);
  await report.getByRole('button', { name: 'Desfazer lote' }).click();
  await report.getByRole('button', { name: 'Confirmar reversão' }).click();
  await expect(report.getByRole('status')).toContainText('Importação desfeita.');
});
