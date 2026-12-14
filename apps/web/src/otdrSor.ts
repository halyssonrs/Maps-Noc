// Bounded read-only event extraction for the SR-4731 2.x Map directory and
// v2 FxdParams/KeyEvents layouts. Independent implementation; layout reference:
// https://otdrmaster.github.io/sor-format/docs/sor-format.html
// KeyEvents positions encode one-way propagation time (100 ps units); the
// conventional round-trip /2 factor must not be applied a second time.
import { routeLength, validPosition } from './geography';
import type { Coordinate } from './data';

export const maxSorBytes = 5 * 1024 * 1024;
const maxEvents = 2048;
const speedOfLight = 299792458;
const decoder = new TextDecoder('windows-1252');

export type SorEvent = {
  number: number; distance: number; loss: number; reflectance: number; slope: number;
  code: string; technique: string; comment: string;
};
export type SorTrace = {
  version: number; ior: number; wavelength: number; traceType: string;
  acquisitionOffsetM: number; frontPanelOffsetM: number; events: SorEvent[];
};

function broken(): never {
  throw new Error('Arquivo SOR truncado, corrompido ou com estrutura incompatível.');
}

class Region {
  constructor(private view: DataView, public pos: number, public end: number) {}
  skip(n: number) {
    if (n < 0 || this.pos + n > this.end) broken();
    const old = this.pos;
    this.pos += n;
    return old;
  }
  u16() { return this.view.getUint16(this.skip(2), true); }
  i16() { return this.view.getInt16(this.skip(2), true); }
  u32() { return this.view.getUint32(this.skip(4), true); }
  i32() { return this.view.getInt32(this.skip(4), true); }
  ascii(n: number) {
    const start = this.skip(n);
    return decoder.decode(new Uint8Array(this.view.buffer, start, n));
  }
  string(limit: number) {
    const start = this.pos;
    while (this.pos < this.end && this.pos - start <= limit) {
      if (this.view.getUint8(this.pos++) === 0) {
        return decoder.decode(new Uint8Array(this.view.buffer, start, this.pos - start - 1));
      }
    }
    return broken();
  }
}

const crcTable = Uint16Array.from({ length: 256 }, (_, index) => {
  let crc = index << 8;
  for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0);
  return crc & 0xffff;
});

export function sorChecksum(bytes: Uint8Array) {
  let crc = 0xffff;
  for (const byte of bytes) crc = ((crc << 8) & 0xffff) ^ crcTable[(crc >> 8) ^ byte];
  return crc;
}

export function parseSor(buffer: ArrayBuffer): SorTrace {
  if (buffer.byteLength > maxSorBytes) throw new Error('O arquivo SOR excede 5 MiB.');
  if (buffer.byteLength < 12) return broken();
  const view = new DataView(buffer);
  const map = new Region(view, 0, buffer.byteLength);
  if (map.ascii(4) !== 'Map\0') throw new Error('Este leitor aceita arquivos SOR Telcordia SR-4731 2.x com diretório Map.');
  const revision = map.u16();
  if (revision < 200 || revision >= 300) throw new Error('Versão SOR não suportada. Exporte no formato Telcordia 2.x.');
  const mapEnd = map.u32();
  const blockCount = map.u16();
  if (mapEnd < 12 || mapEnd >= buffer.byteLength || blockCount < 4 || blockCount > 128) return broken();
  map.end = mapEnd;
  const blocks = new Map<string, { start: number; end: number; revision: number }>();
  let offset = mapEnd;
  for (let i = 1; i < blockCount; i++) {
    const name = map.string(80);
    const blockRevision = map.u16();
    const size = map.u32();
    if (!/^[\x21-\x7e]+$/.test(name) || name === 'Map' || blocks.has(name) || !size || offset + size > buffer.byteLength) return broken();
    blocks.set(name, { start: offset, end: offset + size, revision: blockRevision });
    offset += size;
  }
  if (map.pos !== mapEnd || offset !== buffer.byteLength) return broken();
  const checksum = blocks.get('Cksum');
  if (!checksum || checksum.end !== buffer.byteLength || checksum.start !== buffer.byteLength - 8) {
    throw new Error('O arquivo SOR não tem o bloco de verificação Cksum esperado.');
  }
  function open(name: string) {
    const block = blocks.get(name);
    if (!block) throw new Error('O arquivo SOR não contém a tabela de eventos e os parâmetros necessários.');
    if (block.revision !== 200) throw new Error(`Revisão de bloco não suportada: ${name}.`);
    const reader = new Region(view, block.start, block.end);
    if (reader.string(80) !== name) return broken();
    return reader;
  }
  const expected = open('Cksum').u16();
  if (sorChecksum(new Uint8Array(buffer, 0, buffer.byteLength - 2)) !== expected) {
    throw new Error('A soma de verificação do SOR não confere. Exporte novamente a medição.');
  }

  const fixed = open('FxdParams');
  fixed.skip(6); // date and display unit (event propagation time units are fixed)
  const wavelength = fixed.u16() / 10;
  const acquisitionOffset = fixed.i32();
  fixed.skip(4); // acquisition offset distance (redundant display metadata)
  const pulseCount = fixed.u16();
  if (pulseCount !== 1) throw new Error('Este leitor aceita traços com uma única largura de pulso no arquivo.');
  fixed.skip(10); // pulse width, sample spacing and number of points
  const ior = fixed.u32() / 100000;
  if (ior < 1 || ior > 2 || wavelength < 600 || wavelength > 1800) return broken();
  fixed.skip(16); // backscatter, averages, averaging time, range time and distance
  const frontPanelOffset = fixed.i32();
  fixed.skip(12); // instrument noise/power offsets and thresholds
  const traceType = fixed.ascii(2);
  fixed.skip(16); // instrument window coordinates
  const metersPerTick = speedOfLight * 1e-10 / ior;

  const table = open('KeyEvents');
  const count = table.u16();
  if (count === 0) throw new Error('O arquivo SOR não tem eventos registrados pelo OTDR.');
  if (count > maxEvents || table.end - table.pos < count * 43 + 22) return broken();
  const events: SorEvent[] = [];
  for (let i = 0; i < count; i++) {
    const number = table.u16();
    const distance = table.u32() * metersPerTick;
    const slope = table.i16() / 1000;
    const loss = table.i16() / 1000;
    const reflectance = table.i32() / 1000;
    const code = table.ascii(6);
    const technique = table.ascii(2);
    if (!/^[\x20-\x7e]{6}$/.test(code) || !/^[\x20-\x7e]{2}$/.test(technique)) return broken();
    table.skip(20); // marker positions used by the instrument
    const comment = table.string(4096);
    events.push({ number, distance, slope, loss, reflectance, code, technique, comment });
  }
  table.skip(22); // end-to-end loss and ORL summary
  return { version: revision / 100, ior, wavelength, traceType, events,
    acquisitionOffsetM: acquisitionOffset * metersPerTick, frontPanelOffsetM: frontPanelOffset * metersPerTick };
}

export async function readSor(file: File) {
  if (!/\.sor$/i.test(file.name)) throw new Error('Selecione um arquivo com extensão .sor.');
  if (file.size > maxSorBytes) throw new Error('O arquivo SOR excede 5 MiB.');
  return parseSor(await file.arrayBuffer());
}

export type SurveyRoute = { points: Coordinate[]; cumulative: number[]; length: number };

export function surveyRoute(points: unknown): SurveyRoute | null {
  if (!Array.isArray(points) || points.length < 2 || !points.every(validPosition)) return null;
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) {
    cumulative.push(cumulative[i - 1] + routeLength([points[i - 1], points[i]]));
  }
  const length = cumulative[cumulative.length - 1];
  return length > 0 ? { points, cumulative, length } : null;
}

export function estimateSorPoint(route: SurveyRoute, eventM: number, startM: number, cableLengthM: number,
  direction: 'A' | 'Z'): Coordinate | null {
  if (![eventM, startM, cableLengthM].every(Number.isFinite) || cableLengthM <= 0) return null;
  const along = eventM - startM;
  if (along < 0 || along > cableLengthM) return null;
  const fraction = along / cableLengthM;
  const target = route.length * (direction === 'A' ? fraction : 1 - fraction);
  const { cumulative, points } = route;
  if (target <= 0) return points[0];
  if (target >= route.length) return points[points.length - 1];
  let low = 1;
  let high = cumulative.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (cumulative[mid] < target) low = mid + 1;
    else high = mid;
  }
  const span = cumulative[low] - cumulative[low - 1];
  if (span <= 0) return points[low];
  const k = (target - cumulative[low - 1]) / span;
  const [aX, aY] = points[low - 1];
  const [bX, bY] = points[low];
  // Interpolation on the stored linestring, using geodesic segment lengths.
  // Avoid the wrong arc when the route crosses the date line.
  const deltaLon = ((bX - aX + 540) % 360) - 180;
  const lng = (((aX + deltaLon * k) + 540) % 360) - 180;
  return [lng, aY + (bY - aY) * k];
}
