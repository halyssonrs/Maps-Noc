import type { Inventory, InventoryLink, Port } from './inventory';

// Only the model description may suggest a count: never the asset name,
// rack height or the number of currently imported interfaces.
export function suggestedDioCapacity(model: string | null | undefined) {
  const value = model ?? '';
  if (!/\b(?:dio|odf|distribuidor [óo]ptico)\b/i.test(value)) return undefined;
  if (/\b\d+\s*(?:[\/–-]|a\b|ou\b)\s*\d+\s*(?:fo|fibras?)\b/i.test(value)) return undefined;
  const counts = new Set([...value.matchAll(/\b([0-9]{1,3})\s*(?:fo|fibras?)\b/gi)].map(match => Number(match[1])));
  const count = [...counts][0];
  return counts.size === 1 && count >= 1 && count <= 144 ? count : undefined;
}

export function isOpticalDio(asset: {kind: string; model?: string | null}, ports: Pick<Port, 'kind' | 'editor_fiber_id'>[]) {
  if (!['dio', 'odf'].includes(asset.kind)) return false;
  if (/\b(?:poe|rj[ -]?45|ethernet)\b/i.test(asset.model ?? '')) return false;
  const physical = ports.filter(port => port.editor_fiber_id == null);
  return !physical.length || physical.some(port => port.kind === 'optical');
}

export function dioPosition(port: Port) {
  const match = port.label.trim().match(/^(?:(IN|OUT|FRENTE|TRASEIRA|ENTRADA|SA[IÍ]DA|REAR|FRONT)[\s_-]*)?0*(\d+)$/i);
  if (!match || port.kind !== 'optical' || port.editor_fiber_id != null || !port.direction) return null;
  const prefix = (match[1] ?? '').toUpperCase();
  if (['IN','FRENTE','ENTRADA','FRONT'].includes(prefix) && port.direction !== 'in') return null;
  if (['OUT','TRASEIRA','SAIDA','SAÍDA','REAR'].includes(prefix) && port.direction !== 'out') return null;
  return Number(match[2]);
}

export function externalLinks(data: Inventory): InventoryLink[] {
  const ports = new Map(data.ports.map(p => [p.id,p]));
  const assets = new Map(data.assets.map(a => [a.id,a]));
  return data.links.filter(link => {
    const a = ports.get(link.upstream_port_id), z = ports.get(link.downstream_port_id);
    return !(link.kind === 'patch' && a && z && a.asset_id === z.asset_id &&
      ['dio','odf'].includes(assets.get(a.asset_id)?.kind ?? '') && a.direction === 'in' && z.direction === 'out');
  });
}
