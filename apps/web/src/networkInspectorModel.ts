import type { Inventory } from './inventory';
import type { SearchResult } from './data';

export type NetworkTarget = { kind: 'site' | 'asset' | 'port' | 'cable'; id: number };
export type NetworkHistory = { entries: NetworkTarget[]; index: number };
export const emptyNetworkHistory: NetworkHistory = { entries: [], index: -1 };
export const targetKey = (target: NetworkTarget) => `${target.kind}:${target.id}`;
export const maxHistory = 24;

export function visitTarget(history: NetworkHistory, target: NetworkTarget): NetworkHistory {
  const current = history.entries[history.index];
  if (current && targetKey(current) === targetKey(target)) return history;
  const entries = [...history.entries.slice(0, history.index + 1), target].slice(-maxHistory);
  return { entries, index: entries.length - 1 };
}

const types: Record<string, string> = {
  olt: 'OLT', rack: 'Rack', cto: 'CTO', splice: 'Caixa de emenda', switch: 'Switch',
  ont: 'ONU/ONT', dio: 'DIO', odf: 'DIO', router: 'Roteador', splitter: 'Splitter', pole: 'Poste',
  server: 'Servidor', equipment: 'Equipamento', optical_module: 'Módulo óptico', patch_cord: 'Cordão óptico',
  pon: 'PON', optical: 'Porta óptica', ethernet: 'Porta Ethernet',
};
export const networkKindLabel = (kind: string) => types[kind] ?? 'Elemento';

function indexBy<T>(rows: readonly T[], key: (row: T) => number | null | undefined) {
  const index = new Map<number, T[]>();
  for (const row of rows) {
    const id = key(row);
    if (id == null) continue;
    const bucket = index.get(id);
    if (bucket) bucket.push(row);
    else index.set(id, [row]);
  }
  return index;
}

export function createNetworkIndex(data: Inventory) {
  const sites = new Map(data.sites.map(row => [row.id, row]));
  const assets = new Map(data.assets.map(row => [row.id, row]));
  const ports = new Map(data.ports.map(row => [row.id, row]));
  const cables = new Map(data.cables.map(row => [row.id, row]));
  const fibers = new Map(data.fibers.map(row => [row.id, row]));
  const mounted = indexBy(data.assets, row => row.mount_id);
  const siteAssets = indexBy(data.assets, row => row.site_id);
  const assetPorts = indexBy(data.ports, row => row.asset_id);
  const placements = indexBy(data.rack_placements ?? [], row => row.rack_id);
  const placesByAsset = indexBy(data.rack_placements ?? [], row => row.asset_id);
  const endsBySite = indexBy(data.cables.flatMap(cable => [
    { id: cable.id, point: cable.origin_site_id }, { id: cable.id, point: cable.destination_site_id },
  ]), row => row.point);
  const endsByAsset = indexBy(data.cables.flatMap(cable => [
    { id: cable.id, point: cable.origin_asset_id }, { id: cable.id, point: cable.destination_asset_id },
  ]), row => row.point);
  const linked = indexBy(data.links.flatMap(link => [
    { id: link.upstream_port_id, peer: link.downstream_port_id, link },
    { id: link.downstream_port_id, peer: link.upstream_port_id, link },
  ]), row => row.id);
  const linkedByCable = indexBy(data.links.map(link => ({ link, cableId: link.fiber_id == null ? undefined : fibers.get(link.fiber_id)?.cable_id })), row => row.cableId);
  // Some box ports register a fiber explicitly before a fusion exists.
  const portCable = (port: Inventory['ports'][number]) => port.editor_fiber_id == null ? undefined : fibers.get(port.editor_fiber_id)?.cable_id;
  const terminatedByCable = indexBy(data.ports, portCable);
  const assetRack = (id: number) => {
    const asset = assets.get(id);
    if (!asset) return undefined;
    const matching = (placesByAsset.get(id) ?? []).map(row => assets.get(row.rack_id))
      .find(row => row?.kind === 'rack' && row.site_id === asset.site_id);
    const mount = asset.mount_id == null ? undefined : assets.get(asset.mount_id);
    return matching ?? (mount?.kind === 'rack' && mount.site_id === asset.site_id ? mount : undefined);
  };

  function item(target: NetworkTarget) {
    if (target.kind === 'site') {
      const site = sites.get(target.id);
      return site && { label: site.code, type: 'POP', detail: site.name, point: site.geometry?.coordinates };
    }
    if (target.kind === 'cable') {
      const cable = cables.get(target.id);
      return cable && { label: cable.code, type: 'Cabo óptico', detail: cable.name, geometry: cable.geometry };
    }
    if (target.kind === 'port') {
      const port = ports.get(target.id);
      const asset = port && assets.get(port.asset_id);
      return port && asset && { label: port.label, type: networkKindLabel(port.kind), detail: asset.code };
    }
    const asset = assets.get(target.id);
    return asset && { label: asset.code, type: networkKindLabel(asset.kind), detail: asset.name, point: asset.geometry?.coordinates };
  }

  function parents(target: NetworkTarget): NetworkTarget[] {
    if (target.kind === 'site' || target.kind === 'cable') return [];
    const port = target.kind === 'port' ? ports.get(target.id) : undefined;
    const asset = assets.get(port?.asset_id ?? (target.kind === 'asset' ? target.id : -1));
    if (!asset) return [];
    const site = asset.site_id == null ? undefined : sites.get(asset.site_id);
    const rack = assetRack(asset.id);
    return [
      ...(site ? [{ kind: 'site' as const, id: site.id }] : []),
      ...(rack && rack.id !== asset.id ? [{ kind: 'asset' as const, id: rack.id }] : []),
      ...(port ? [{ kind: 'asset' as const, id: asset.id }] : []),
    ];
  }

  function related(target: NetworkTarget) {
    const found = new Map<string, { target: NetworkTarget; group: string }>();
    const add = (group: string, kind: NetworkTarget['kind'], id?: number | null) => {
      if (id == null) return;
      const next = { kind, id };
      const key = targetKey(next);
      if (key !== targetKey(target) && !found.has(key) && item(next)) found.set(key, { target: next, group });
    };
    const cableRefs = (id: number) => {
      for (const { peer, link } of linked.get(id) ?? []) {
        add('Portas conectadas', 'port', peer);
        if (link.fiber_id != null) add('Cabos vinculados', 'cable', fibers.get(link.fiber_id)?.cable_id);
      }
      const port = ports.get(id);
      if (port) add('Cabos vinculados', 'cable', portCable(port));
    };
    if (target.kind === 'site') {
      for (const asset of siteAssets.get(target.id) ?? []) {
        add(asset.kind === 'rack' ? 'Racks' : 'Equipamentos e infraestrutura', 'asset', asset.id);
      }
      for (const cable of endsBySite.get(target.id) ?? []) add('Cabos vinculados', 'cable', cable.id);
    } else if (target.kind === 'asset') {
      const asset = assets.get(target.id);
      if (!asset) return [];
      if (asset.kind === 'rack') {
        for (const row of placements.get(asset.id) ?? []) add('Equipamentos montados', 'asset', row.asset_id);
      }
      for (const row of mounted.get(asset.id) ?? []) add('Equipamentos montados', 'asset', row.id);
      const ports = assetPorts.get(asset.id) ?? [];
      for (const port of ports) add('Portas cadastradas', 'port', port.id);
      for (const cable of endsByAsset.get(asset.id) ?? []) add('Cabos vinculados', 'cable', cable.id);
      for (const port of ports) cableRefs(port.id);
    } else if (target.kind === 'port') {
      cableRefs(target.id);
    } else {
      const cable = cables.get(target.id);
      if (!cable) return [];
      add('Extremidade A', 'asset', cable.origin_asset_id);
      add('Extremidade A', 'site', cable.origin_site_id);
      add('Extremidade Z', 'asset', cable.destination_asset_id);
      add('Extremidade Z', 'site', cable.destination_site_id);
      for (const { link } of linkedByCable.get(cable.id) ?? []) {
        for (const id of [link.upstream_port_id, link.downstream_port_id]) {
          add('Equipamentos conectados', 'asset', ports.get(id)?.asset_id);
          add('Portas cadastradas', 'port', id);
        }
      }
      for (const port of terminatedByCable.get(cable.id) ?? []) {
        add('Equipamentos conectados', 'asset', port.asset_id);
        add('Portas cadastradas', 'port', port.id);
      }
    }
    return [...found.values()];
  }

  return { sites, assets, ports, cables, item, related, parents, assetRack };
}

export type NetworkIndex = ReturnType<typeof createNetworkIndex>;

export function searchNetworkInventory(data: Inventory, ponScope?: string): SearchResult[] {
  const assets = new Map(data.assets.map(asset => [asset.id, asset]));
  return [
    ...data.sites.map(row => ({ label: row.code, detail: `POP · ${row.name}`, target: { kind: 'site' as const, id: row.id } })),
    ...data.assets.map(row => ({ label: row.code, detail: [networkKindLabel(row.kind), row.name, row.vendor, row.model].filter(Boolean).join(' · '),
      target: { kind: 'asset' as const, id: row.id } })),
    ...data.cables.map(row => ({ label: row.code, detail: `Cabo óptico · ${row.name}`, target: { kind: 'cable' as const, id: row.id } })),
    ...data.ports.flatMap(port => {
      const asset = assets.get(port.asset_id);
      if (!asset || (ponScope && port.kind === 'pon' && String(port.id) !== ponScope)) return [];
      return [{ label: `${asset.code} · ${port.label}`, detail: `${networkKindLabel(port.kind)} · ${asset.name}`,
        target: { kind: 'port' as const, id: port.id } }];
    }),
  ];
}
