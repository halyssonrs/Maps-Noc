import type { EquipmentVisual } from './EquipmentPhoto';
import type { Port } from './inventory';

// Pixel centers measured on the bundled 1200 × 112 H24X6C front. The
// photo labels the two rows 1/2, 3/4 and 5/6. Never reuse these coordinates
// on another chassis or a catalog upload, even for the same model.
const h24Front = 'huawei-s6730-h24x6c.webp';
export function calibratedRackImage(file?: string) {
  return file === h24Front;
}

export function rackPanelPorts(visual: EquipmentVisual | undefined, ports: Port[]) {
  if (visual?.has_image || !calibratedRackImage(visual?.networkPanel?.file)) return [];
  const positions = ports.flatMap(port => {
    const role = /^(?:100GE|40GE)\d+\/0\/([1-6])$/i.exec(port.label.trim());
    if (port.kind !== 'optical' || !role) return [];
    const n = Number(role[1]);
    return [{ port, n, x: [1013, 1083, 1153][Math.floor((n - 1) / 2)] / 12,
      y: (n % 2 ? 43 : 85) / 1.12 }];
  });
  const counts = new Map<number, number>();
  for (const { n } of positions) counts.set(n, (counts.get(n) ?? 0) + 1);
  // If import lists aliases or stack members on this same asset, don't choose
  // between two interfaces competing for the same physical cage.
  return positions.filter(({ n }) => counts.get(n) === 1);
}

export function rackModuleLabel(port: Port) {
  if (port.module_form_factor && !/^QSFP(?:28|\+)?$/i.test(port.module_form_factor.trim())) return;
  return [port.module_profile_label || port.module_profile_code, port.module_part_number]
    .filter(value => value?.trim()).join(' · ') || undefined;
}
