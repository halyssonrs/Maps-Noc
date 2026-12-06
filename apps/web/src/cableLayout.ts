import type { CableRecord, CableTemplate, Fiber, FiberStatus } from './inventory';

const tia = ['#2274df', '#f28a2d', '#349955', '#8b5d3c', '#8f98a1', '#f4f5f7', '#d64141', '#17191f', '#f0ce31', '#8546bc', '#eb79a6', '#3ac2c0'];
const brazil = [tia[2], tia[8], tia[5], tia[0], tia[6], tia[9], tia[3], tia[10], tia[7], tia[4], tia[1], tia[11]];
const legacy = ['#4a91ff', '#ff9b47', '#50bf77', '#9c7458', '#a5abb6', '#f3f4f6', '#f85e65', '#17191f', '#f4d64e', '#a87bfa', '#f797c7', '#49d5d7'];

export const colorStandards = { legacy: 'Cores históricas / ilustrativas', abnt: 'Brasileiro (ABNT/Anatel)', tia598: 'TIA-598', custom: 'Personalizado pelo fabricante' };
export const fiberStatuses: Record<FiberStatus, string> = { free: 'Livre', occupied: 'Ocupada', reserved: 'Reservada', maintenance: 'Em manutenção' };
export const fiberStatus = (fiber: Fiber, occupied: ReadonlySet<number | null>): FiberStatus => fiber.status ?? (occupied.has(fiber.id) ? 'occupied' : 'free');

export interface CableMark { color?: string; mark?: string; tracer?: string }
export type LaidFiber = Fiber & CableMark & { tube: number; position: number };

function tiaMark(position: number, tube: boolean): CableMark {
  const index = position % tia.length;
  const group = Math.floor(position / tia.length);
  if (!group) return { color: tia[index] };
  if (!tube) return { color: tia[index], mark: `Grupo ${group + 1}` };
  if (group === 1) return index === 7
    ? { color: tia[index], tracer: tia[8], mark: 'Faixa amarela' }
    : { color: tia[index], tracer: tia[7], mark: 'Faixa preta' };
  if (group === 2) return index === 6
    ? { color: tia[index], tracer: tia[8], mark: 'Faixa amarela' }
    : { color: tia[index], tracer: tia[6], mark: 'Faixa vermelha' };
  return { color: tia[index], mark: `Grupo ${group + 1}` };
}

function identity(template: CableTemplate | undefined, index: number, position: number, tube: boolean): CableMark {
  const colors = tube ? template?.tube_colors : template?.fiber_colors;
  const marks = tube ? template?.tube_marks : template?.fiber_marks;
  const standard = template?.color_standard;
  let preset: CableMark = {};
  if (standard === 'abnt') {
    preset = tube ? { color: brazil[Math.min(position, 2)], mark: ['Piloto', 'Direcional', 'Normal'][Math.min(position, 2)] }
      : { color: brazil[position % 12], mark: position >= 12 ? `Grupo ${Math.floor(position / 12) + 1}` : undefined };
  } else if (standard === 'tia598') {
    preset = tiaMark(position, tube);
  } else if (!tube && standard !== 'custom') {
    preset.color = legacy[position % legacy.length];
  }
  const sequenceIndex = (length: number) => tube || length === template?.strand_count ? index : position;
  const override = marks?.length ? marks[sequenceIndex(marks.length)] : undefined;
  const color = colors?.length ? colors[sequenceIndex(colors.length) % colors.length] : undefined;
  const tracer = override && /^#[0-9a-f]{6}$/i.test(override) ? override : undefined;
  return { color: color ?? preset.color, mark: override || preset.mark, tracer: tracer ?? (color || override ? undefined : preset.tracer) };
}

export function cableFiberLayout(cable: CableRecord | undefined, template: CableTemplate | undefined, fibers: Fiber[]) {
  const perTube = template?.fibers_per_tube ?? (cable?.tube_count ? Math.ceil(fibers.length / cable.tube_count) : 0);
  const groups = new Map<number, { mark: CableMark; fibers: LaidFiber[] }>();
  for (const fiber of fibers) {
    const index = fiber.strand - 1;
    const tube = fiber.tube_number ?? (perTube ? Math.floor(index / perTube) + 1 : 0);
    const position = fiber.position_in_tube != null ? fiber.position_in_tube - 1 : perTube ? index % perTube : index;
    const group = groups.get(tube) ?? { mark: tube ? identity(template, tube - 1, tube - 1, true) : {}, fibers: [] };
    group.fibers.push({ ...fiber, ...identity(template, index, position, false), tube, position: position + 1 });
    groups.set(tube, group);
  }
  return groups;
}

export const fiberLabel = (fiber: LaidFiber) => `Fibra ${fiber.strand}${fiber.tube ? ` · tubo ${fiber.tube}/${fiber.position}` : ''}${fiber.mark ? ` · ${fiber.mark}` : ''}`;
