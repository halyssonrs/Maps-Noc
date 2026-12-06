import type { CableRecord, CableTemplate, Fiber } from './inventory';

const fallback = ['#4a91ff', '#ff9b47', '#50bf77', '#9c7458', '#a5abb6', '#f3f4f6', '#f85e65', '#17191f', '#f4d64e', '#a87bfa', '#f797c7', '#49d5d7'];

export function cableFiberLayout(cable: CableRecord | undefined, template: CableTemplate | undefined, fibers: Fiber[]) {
  const perTube = template?.fibers_per_tube || (cable?.tube_count ? fibers.length / cable.tube_count : 0);
  const fiberColors = template?.fiber_colors?.length ? template.fiber_colors : fallback;
  const tubeColors = template?.tube_colors ?? [];
  const groups = new Map<number, { color?: string; fibers: (Fiber & { color: string })[] }>();
  for (const fiber of fibers) {
    const tube = perTube > 0 ? Math.floor((fiber.strand - 1) / perTube) + 1 : 0;
    const index = template?.fiber_colors?.length === fibers.length || !perTube ? fiber.strand - 1 : (fiber.strand - 1) % perTube;
    const color = fiberColors[index % fiberColors.length];
    const group = groups.get(tube);
    if (group) group.fibers.push({ ...fiber, color });
    else groups.set(tube, { color: tube > 0 && tubeColors.length ? tubeColors[(tube - 1) % tubeColors.length] : undefined,
      fibers: [{ ...fiber, color }] });
  }
  return groups;
}
