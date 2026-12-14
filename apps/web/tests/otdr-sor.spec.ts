import { expect, test } from '@playwright/test';
import { estimateSorPoint, maxSorBytes, parseSor, sorChecksum, surveyRoute } from '../src/otdrSor';

function syntheticSor({ ior = 150000, version = 200, pulses = 1, count = 3 } = {}) {
  const fixed = Buffer.alloc(82);
  fixed.write('mt', 4);
  fixed.writeUInt16LE(13100, 6);
  fixed.writeInt32LE(250, 8);
  fixed.writeUInt16LE(pulses, 16);
  fixed.writeUInt16LE(10, 18);
  fixed.writeUInt32LE(ior, 28);
  fixed.writeInt32LE(-400, 48);
  fixed.write('ST', 64);
  const events = Buffer.alloc(2 + 3 * 43 + 22);
  events.writeUInt16LE(count);
  [5000, 30000, 80000].forEach((ticks, i) => {
    const at = 2 + i * 43;
    events.writeUInt16LE(i + 1, at);
    events.writeUInt32LE(ticks, at + 2);
    events.writeInt16LE(352, at + 6);
    events.writeInt16LE(i === 1 ? -150 : 200, at + 8);
    events.writeInt32LE(i === 1 ? -45000 : 0, at + 10);
    events.write(i === 1 ? '1F9999LS' : '0F9999LS', at + 14);
  });
  const blocks = [
    ['FxdParams', fixed], ['VendorDemo', Buffer.from('ignored')], ['KeyEvents', events], ['Cksum', Buffer.alloc(2)]
  ] as const;
  const map = Buffer.alloc(12 + blocks.reduce((sum, [name]) => sum + name.length + 7, 0));
  map.write('Map\0');
  map.writeUInt16LE(version, 4);
  map.writeUInt32LE(map.length, 6);
  map.writeUInt16LE(blocks.length + 1, 10);
  let next = 12;
  const payloads = blocks.map(([name, body]) => {
    const prefix = Buffer.from(name + '\0');
    map.set(prefix, next);
    next += prefix.length;
    map.writeUInt16LE(200, next);
    map.writeUInt32LE(prefix.length + body.length, next + 2);
    next += 6;
    return Buffer.concat([prefix, body]);
  });
  const file = Buffer.concat([map, ...payloads]);
  file.writeUInt16LE(sorChecksum(file.subarray(0, file.length - 2)), file.length - 2);
  return file;
}

function arrayBuffer(file: Buffer): ArrayBuffer {
  return Uint8Array.from(file).buffer;
}

test('lê eventos V2 com unidade de propagação, IOR, sinais de dB e offsets', () => {
  expect(sorChecksum(Buffer.from('123456789'))).toBe(0x29b1);
  const trace = parseSor(arrayBuffer(syntheticSor()));
  expect(trace).toMatchObject({ version: 2, ior: 1.5, wavelength: 1310, traceType: 'ST' });
  expect(trace.acquisitionOffsetM).toBeCloseTo(4.99654);
  expect(trace.frontPanelOffsetM).toBeCloseTo(-7.99447);
  expect(trace.events[1]).toMatchObject({ number: 2, code: '1F9999', technique: 'LS', loss: -.15, reflectance: -45, slope: .352 });
  expect(trace.events[1].distance).toBeCloseTo(599.584916);
});

test('rejeita checksum inválido, limites, estrutura truncada, pulso e versão incompatíveis', () => {
  const altered = syntheticSor();
  altered[altered.length - 9] ^= 0x01;
  expect(() => parseSor(arrayBuffer(altered))).toThrow(/verificação/);
  expect(() => parseSor(arrayBuffer(syntheticSor().subarray(0, -1)))).toThrow(/estrutura/);
  expect(() => parseSor(new ArrayBuffer(maxSorBytes + 1))).toThrow(/5 MiB/);
  expect(() => parseSor(arrayBuffer(syntheticSor({ count: 2049 })))).toThrow(/estrutura/);
  expect(() => parseSor(arrayBuffer(syntheticSor({ count: 0 })))).toThrow(/não tem eventos/);
  expect(() => parseSor(arrayBuffer(syntheticSor({ ior: 0 })))).toThrow(/estrutura/);
  expect(() => parseSor(arrayBuffer(syntheticSor({ pulses: 2 })))).toThrow(/pulso/);
  expect(() => parseSor(arrayBuffer(syntheticSor({ version: 100 })))).toThrow(/Versão/);
});

test('projeta por comprimento calibrado, sentido invertido e não arrasta eventos externos para as pontas', () => {
  const route = surveyRoute([[0, 0], [.001, 0], [.004, 0]])!;
  const point = estimateSorPoint(route, 350, 100, 1000, 'A')!;
  expect(point[0]).toBeCloseTo(.001, 9);
  expect(estimateSorPoint(route, 350, 100, 1000, 'Z')?.[0]).toBeCloseTo(.003, 9);
  expect(estimateSorPoint(route, 99, 100, 1000, 'A')).toBeNull();
  expect(estimateSorPoint(route, 1101, 100, 1000, 'Z')).toBeNull();
  expect(estimateSorPoint(route, 500, 100, 0, 'Z')).toBeNull();
  expect(surveyRoute([[181, 0], [182, 0]])).toBeNull();
  expect(surveyRoute([[1, 1], [1, 1]])).toBeNull();
});

test('abre Engenharia, importa sem upload e localiza evento do cabo após confirmar calibração reversa', async ({ page }) => {
  const nonReadApi: string[] = [];
  await page.route('**/api/v1/**', route => {
    if (route.request().method() !== 'GET') nonReadApi.push(route.request().method());
    return route.fulfill({ status: 503, json: { detail: 'Off-line no teste' } });
  });
  await page.route('**/api/v1/inventory', route => route.fulfill({ json: {
    sites: [], assets: [], ports: [], fibers: [], links: [], services: [], customers: [], ctos: [], backbone: [],
    equipment_templates: [], cable_templates: [], cables: [{
      id: 5, code: 'CABO-OTDR-PILOTO', name: 'Cabo fictício', geometry: { type: 'LineString', coordinates: [[-38.2, -4.5], [-38.19, -4.5]] },
      measured_m: 1200, reserve_m: 40, route_m: 1110, pole_ids: [], template_id: null,
    }],
  } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Engenharia', exact: true }).click();
  await page.getByRole('button', { name: 'Importar OTDR', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Importação de eventos OTDR' });
  const file = syntheticSor();
  await panel.getByLabel('Arquivo OTDR (.sor)').setInputFiles({ name: 'ficticio.sor', mimeType: 'application/octet-stream', buffer: file });
  await expect(panel.getByText('Evento 2 · 599,58 m')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Localizar evento/ })).toHaveCount(0);
  await panel.getByLabel('Cabo do inventário').selectOption('5');
  await panel.getByLabel('Ponta da medição').selectOption('Z');
  await panel.getByLabel('Leitura no início do cabo (m)').fill('100');
  await panel.getByLabel('Comprimento físico do cabo A–Z (m)').fill('1200');
  await panel.getByLabel(/Confirmo o sentido/).check();
  await expect(panel.getByRole('button', { name: 'Localizar evento 2 no mapa' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Localizar evento 3 no mapa' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Localizar evento 2 no mapa' }).click();
  const expectedLng = -38.19 - (599.584916 - 100) / 1200 * .01;
  await expect.poll(() => page.evaluate(() => (window as any).__soulMap.getCenter().lng)).toBeCloseTo(expectedLng, 5);
  await expect(page.getByRole('region', { name: 'Ponto de engenharia no mapa' })).toContainText('Evento OTDR estimado');
  await expect.poll(() => page.evaluate(async () => (await (window as any).__soulMap.getSource('noc-imports').getData()).features.filter((f: any) => f.properties.engineering_marker).length)).toBe(1);
  await panel.getByLabel('Leitura no início do cabo (m)').fill('101');
  await expect(page.getByRole('region', { name: 'Ponto de engenharia no mapa' })).toHaveCount(0);
  expect(nonReadApi).toEqual([]);
});
