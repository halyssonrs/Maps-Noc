import type { Inventory, InventoryLink, Port } from './inventory';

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
