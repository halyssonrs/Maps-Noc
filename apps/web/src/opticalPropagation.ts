import { cableEndpoint } from './cabling';
// Downstream engineering estimate over saved, directed inventory links.
// Never interprets a cable, a module class or an estimate as live telemetry.
import type { Inventory, InventoryLink, Port, OnuRxSample } from './inventory';

export type OpticalLevel = {
  sourceId: number;
  txDbm: number | null;
  dbm: number | null;
  lossDb: number;
  distanceM: number;
  usesDefaults: boolean;
};
export type FiberLevel = { input: OpticalLevel; output: OpticalLevel; lossDb: number };
type Loss = { db: number; meters: number; pending?: string[]; component: 'fiber' | 'connector' | 'fusion' | 'splitter' | 'passage' };
type LossResult = Loss | string;
export type OpticalPathComponent = Loss & { edgeId: number; fromId: number; toId: number };
const validNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const nonnegative = (value: unknown): value is number => validNumber(value) && value >= 0;

export function propagateOptical(data: Inventory) {
  const assets = new Map(data.assets.map(asset => [asset.id, asset]));
  const ports = new Map(data.ports.filter(port => assets.has(port.asset_id) && cableEndpoint(port).medium === 'optical').map(port => [port.id, port]));
  const cables = new Map(data.cables.map(cable => [cable.id, cable]));
  const fibers = new Map(data.fibers.map(fiber => [fiber.id, fiber]));
  const templates = new Map(data.cable_templates.map(template => [template.id, template]));
  const incoming = new Map<number, number>();
  const outgoing = new Map<number, InventoryLink[]>();
  const levels = new Map<number, OpticalLevel>();
  const fiberLevels = new Map<number, FiberLevel>();
  const components = new Map<number, OpticalPathComponent>();
  const problems = new Map<number, string>();

  // Count even invalid incoming links before accepting a path: never resolve
  // a conflicting branch by picking the first one.
  for (const edge of data.links) {
    incoming.set(edge.downstream_port_id, (incoming.get(edge.downstream_port_id) ?? 0) + 1);
    const list = outgoing.get(edge.upstream_port_id) ?? [];
    list.push(edge);
    outgoing.set(edge.upstream_port_id, list);
  }

  function lossFor(edge: InventoryLink, from: Port, to: Port): LossResult {
    const a = assets.get(from.asset_id)!, b = assets.get(to.asset_id)!;
    if (edge.kind === 'fiber') {
      const fiber = edge.fiber_id == null ? undefined : fibers.get(edge.fiber_id);
      const cable = fiber && cables.get(fiber.cable_id);
      if (!fiber || !cable) return 'Falta o cadastro do cabo ou da fibra.';
      if (fiber.inventory_state === 'maintenance' || fiber.inventory_state === 'reserved') return 'Fibra reservada ou em manutenção.';
      const meters = (cable.measured_m ?? cable.route_m) + cable.reserve_m;
      if (!nonnegative(meters)) return 'Falta a metragem do cabo ou da reserva técnica.';
      const attenuation = templates.get(cable.template_id ?? -1)?.attenuation_db_km?.['1490'];
      return { component: 'fiber', db: meters / 1000 * (nonnegative(attenuation) ? attenuation : 0.25), meters, pending: [
        ...(!nonnegative(attenuation) ? ['Atenuação em 1490 nm não cadastrada (referência: 0,25 dB/km).'] : []),
        ...(cable.measured_m == null ? ['Comprimento medido não cadastrado (usado o traçado).'] : []),
      ] };
    }
    if (edge.kind === 'split') {
      if (a.id !== b.id || from.direction !== 'in' || to.direction !== 'out') return 'Terminações inválidas na divisão interna.';
      // Legacy DIO split edges are physical one-to-one pass-through, not a divider.
      if (a.kind === 'dio' && (outgoing.get(from.id)?.length ?? 0) === 1) return { component: 'connector', db: 0.3, meters: 0,
        pending: ['Perda de adaptação de referência (0,30 dB).'] };
      const profile = a.splitter_profile;
      const position = Number(/^OUT-([1-9]\d*)$/.exec(to.label)?.[1]) - 1;
      if (a.kind !== 'splitter' || !profile || !Number.isInteger(position) || position < 0 || position >= profile.outputs
          || profile.outputs < 2 || !Number.isInteger(profile.outputs)) return 'Falta um perfil de splitter ou uma saída numerada válida.';
      const shares = profile.mode === 'balanced' ? Array(profile.outputs).fill(100 / profile.outputs) : profile.shares;
      if (shares.length !== profile.outputs || shares.some(share => !validNumber(share) || share <= 0 || share >= 100)
          || Math.abs(shares.reduce((sum, share) => sum + share, 0) - 100) > .001) return 'Divisão de potência do splitter ausente ou inválida.';
      const share = shares[position];
      const insertion = profile.insertion_db?.[position];
      if (nonnegative(insertion)) return { component: 'splitter', db: insertion, meters: 0 };
      return { component: 'splitter', db: -10 * Math.log10(share / 100) + (nonnegative(profile.excess_db) ? profile.excess_db : .5),
        meters: 0, pending: [
          'Perda de inserção da saída não cadastrada (usada a divisão teórica).',
          ...(!nonnegative(profile.excess_db) ? ['Perda excedente não cadastrada (referência: 0,50 dB).'] : []),
        ] };
    }
    if (edge.kind !== 'patch') return 'Tipo de ligação sem modelo de perda GPON.';
    if (edge.continuous) return { component: 'passage', db: 0, meters: 0 };
    // A documented fusion costs 0.10 dB; a connector/jumper or internal
    // adapter uses the 0.30 dB reference. Local passive links without
    // connector type are assumed fusion; both assumptions are labeled.
    const fusion = edge.splice_in_edge_id != null || edge.splice_out_edge_id != null ||
      (!edge.cord_template_id && (a.kind === 'splice' || a.kind === 'splitter' || b.kind === 'splice' || b.kind === 'splitter') &&
        !['dio', 'odf', 'olt'].includes(a.kind) && !['dio', 'odf'].includes(b.kind));
    return { component: fusion ? 'fusion' : 'connector', db: fusion ? .1 : .3, meters: 0,
      pending: [fusion ? 'Perda de fusão de referência (0,10 dB).' : 'Perda de conector/jumper de referência (0,30 dB).'] };
  }

  const queue: number[] = [];
  for (const port of ports.values()) {
    if (assets.get(port.asset_id)?.kind !== 'olt' || port.kind !== 'pon' || port.direction !== 'out'
      || port.technology?.toLowerCase().trim() !== 'gpon' || port.module_profile_code?.toLowerCase().includes('xgs')
      || incoming.has(port.id)) continue;
    const tx = validNumber(port.tx_power_dbm) && port.tx_power_dbm >= -100 && port.tx_power_dbm <= 40 ? port.tx_power_dbm : null;
    levels.set(port.id, { sourceId: port.id, txDbm: tx, dbm: tx, lossDb: 0, distanceM: 0, usesDefaults: false });
    queue.push(port.id);
  }

  for (let i = 0; i < queue.length; i++) {
    const from = ports.get(queue[i])!, input = levels.get(from.id)!;
    const edges = outgoing.get(from.id) ?? [];
    // Do not cross active devices: optical input does not turn into output.
    if (!['olt', 'dio', 'odf', 'cto', 'splice', 'splitter'].includes(assets.get(from.asset_id)!.kind)) continue;
    if (edges.length > 1 && (assets.get(from.asset_id)?.kind !== 'splitter' || edges.some(edge => edge.kind !== 'split'))) continue;
    for (const edge of edges) {
      const to = ports.get(edge.downstream_port_id);
      if (!to || incoming.get(to.id) !== 1 || levels.has(to.id) || assets.get(to.asset_id)?.kind === 'olt') continue;
      const loss = lossFor(edge, from, to);
      if (typeof loss === 'string') { problems.set(edge.id, loss); continue; }
      components.set(to.id, { ...loss, edgeId: edge.id, fromId: from.id, toId: to.id });
      const lossDb = input.lossDb + loss.db;
      const output: OpticalLevel = { ...input, lossDb, dbm: input.txDbm === null ? null : input.txDbm - lossDb,
        distanceM: input.distanceM + loss.meters, usesDefaults: input.usesDefaults || Boolean(loss.pending?.length) };
      levels.set(to.id, output);
      if (edge.kind === 'fiber' && edge.fiber_id != null) fiberLevels.set(edge.fiber_id, { input, output, lossDb: loss.db });
      queue.push(to.id);
    }
  }
  return { levels, fiberLevels, components, problems };
}

// A single RX sample can show a discrepancy, never a trend or a rupture.
export const OPTICAL_SHORTFALL_REFERENCE_DB = 3;
export function compareOnuRx(level: OpticalLevel | undefined, sample: OnuRxSample | null | undefined,
  minRxDbm: number | null, now: number) {
  if (!sample || !['live', 'demo'].includes(sample.mode ?? '') || !validNumber(sample.dbm) ||
      sample.dbm < -100 || sample.dbm > 40 || !validNumber(sample.sample_at) ||
      sample.sample_at <= 0 || sample.sample_at > now + 60 || sample.quality === 'unavailable') return { quality: 'unavailable' as const };
  if (sample.quality !== 'fresh' || !validNumber(sample.expires_at) || sample.expires_at <= now)
    return { quality: 'stale' as const, dbm: sample.dbm };
  if (sample.origin === 'olt' && (!level || sample.pon_port_id !== level.sourceId))
    return { quality: 'mismatch' as const, dbm: sample.dbm };
  const difference = validNumber(level?.dbm) ? sample.dbm - level.dbm : null;
  return { quality: 'fresh' as const, dbm: sample.dbm, difference,
    shortfall: difference !== null && difference <= -OPTICAL_SHORTFALL_REFERENCE_DB,
    belowMinimum: validNumber(minRxDbm) && sample.dbm < minRxDbm };
}
