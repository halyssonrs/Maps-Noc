import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import { indexCapacity } from './capacityPlanning';
import { validPosition } from './geography';
import type { Inventory } from './inventory';

export const ponMixedColor = '#aab7c7';
export const ponUnknownColor = '#7c8897';
const palette = ['#48c7ed', '#ffad5a', '#db9bff', '#7de39a', '#ff7f9f', '#f6df73', '#7ba8ff', '#6ee4cb',
  '#ffa5ce', '#bdc36e', '#85a2eb', '#ffc584'] as const;
const collator = new Intl.Collator('pt-BR', {numeric:true});
export type PonColorStatus = 'single' | 'mixed' | 'unknown';
type Target = 'cable' | 'cto';
export type PonColorProps = { kind: Target; target_id: number; code: string; state: PonColorStatus;
  color: string; pon_id: number | null; pon_count: number };
type PonFeature = Feature<LineString | Point, PonColorProps>;
type Entry = { feature: PonFeature; roots: number[] };
export type PonColorCollection = FeatureCollection<LineString | Point, PonColorProps>;
type Branch = { id: number; olt: string; label: string; color: string };
export type PonBranch = Branch & { cables: number; ctos: number };
export type PonColorIndex = { branches: Branch[]; entries: Entry[] };
export type PonColorView = { data: PonColorCollection; branches: PonBranch[]; counts: Record<PonColorStatus, number> };
type ViewOptions = { cableIds?: ReadonlySet<number>; ctoIds?: ReadonlySet<number>;
  showCables?: boolean; showCtos?: boolean; selectedPonId?: number | null };

function validPoint(p: unknown) {
  return validPosition(p) && (p[0] !== 0 || p[1] !== 0);
}

export function indexPonColors(data: Inventory): PonColorIndex {
  const topology = indexCapacity(data);
  const roots = [...topology.ports.values()].filter(port => topology.ponByPort.get(port.id) === port.id);
  const branches = roots.map(port => ({ id: port.id, olt: topology.assets.get(port.asset_id)!.code, label: port.label }))
    .sort((a,b) => collator.compare(a.olt,b.olt) || collator.compare(a.label,b.label) || a.id-b.id)
    .map((branch,index) => ({...branch, color:index<palette.length ? palette[index] : `hsl(${((index*137.508)%360).toFixed(2)}, ${68+(index%3)*7}%, ${55+(index%4)*6}%)`}));
  const byId = new Map(branches.map(branch => [branch.id,branch]));
  const rootsByCable = new Map<number, Set<number>>();
  for (const [id, cables] of topology.cablesByPon) for (const cable of cables) {
    const ids = rootsByCable.get(cable) ?? new Set<number>();
    ids.add(id);
    rootsByCable.set(cable, ids);
  }
  // An occupied strand without a proven PON path may belong to an entirely
  // different system. Don't paint the entire sheath with a sole known root.
  const linkedByFiber = new Map(data.links.filter(edge => edge.kind==='fiber' && edge.fiber_id!=null)
    .map(edge => [edge.fiber_id!,edge] as const));
  function unverified(fibers: Inventory['fibers']) {
    return fibers.some(fiber => {
      const edge = linkedByFiber.get(fiber.id);
      const state = topology.fiberUse(fiber);
      // Unknown and inconsistent documented states cannot prove exclusivity.
      if (state==='unknown') return true;
      if (state!=='occupied') return Boolean(edge);
      if (!edge) return true;
      const start = topology.ponByPort.get(edge.upstream_port_id);
      return start == null || start !== topology.ponByPort.get(edge.downstream_port_id);
    });
  }
  function entry(kind: Target, id: number, code: string, geometry: LineString | Point, rootSet: Set<number>, uncertain: boolean): Entry {
    const roots = [...rootSet].filter(root => byId.has(root));
    const state: PonColorStatus = roots.length>1 ? 'mixed' : roots.length===1 && !uncertain ? 'single' : 'unknown';
    const branch = state==='single' ? byId.get(roots[0])! : undefined;
    return { roots, feature: { type:'Feature', id:`${kind}:${id}`, geometry, properties:{
      kind, target_id:id, code, state, color:branch?.color ?? (state==='mixed'?ponMixedColor:ponUnknownColor),
      pon_id:branch?.id ?? null, pon_count:roots.length,
    }} };
  }
  const entries: Entry[] = [];
  for (const cable of data.cables) {
    if (cable.geometry?.type !== 'LineString' || cable.geometry.coordinates.length < 2 ||
        !cable.geometry.coordinates.every(validPoint)) continue;
    entries.push(entry('cable',cable.id,cable.code,cable.geometry,rootsByCable.get(cable.id) ?? new Set(),
      unverified(topology.fibersByCable.get(cable.id) ?? [])));
  }
  for (const box of data.assets) {
    if (box.kind!=='cto' || box.geometry?.type!=='Point' || !validPoint(box.geometry.coordinates)) continue;
    const { roots } = topology.ctoInventory(box, null);
    const uncertain = roots.size===1 && !topology.ctoInventory(box,[...roots][0]).selectedFeed;
    entries.push(entry('cto',box.id,box.code,box.geometry,roots,uncertain));
  }
  return { branches, entries };
}

export function ponColorView(index: PonColorIndex, options: ViewOptions = {}): PonColorView {
  const selected = options.selectedPonId ?? null;
  const features: PonFeature[] = [];
  const counts: PonColorView['counts'] = { single:0, mixed:0, unknown:0 };
  const stats = new Map<number, { cables: number; ctos: number }>();
  for (const {feature,roots} of index.entries) {
    const {kind,target_id,state} = feature.properties;
    if (kind==='cable' ? options.showCables===false || (options.cableIds && !options.cableIds.has(target_id))
      : options.showCtos===false || (options.ctoIds && !options.ctoIds.has(target_id))) continue;
    for (const root of roots) {
      const count = stats.get(root) ?? {cables:0,ctos:0};
      if (kind==='cable') count.cables++;
      else count.ctos++;
      stats.set(root, count);
    }
    if (selected!=null && !roots.includes(selected)) continue;
    features.push(feature);
    counts[state]++;
  }
  const branches = index.branches.flatMap(branch => {
    const count=stats.get(branch.id);
    return count || selected===branch.id ? [{ ...branch, ...(count ?? {cables:0,ctos:0}) }] : [];
  });
  return { data:{type:'FeatureCollection',features}, branches, counts };
}
