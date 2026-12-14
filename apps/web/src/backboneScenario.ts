export type Endpoint = { port_id: number; port_label: string; asset_id: number; asset_code: string;
  site_id: number | null; site_code: string | null };
export type Link = { id: number; code: string; capacity_bps: number; a: Endpoint; z: Endpoint };
export type Bundle = { id: string; label: string; members: number[] };
export type Circuit = { id: string; label: string; a: number; z: number; members: Link[]; capacity: number };
export type Failure = { circuit: string } | { link: number };
type Site = { id: number; code: string; remaining: number; lost: number };

export function reviewTopology(links: Link[]) {
  const ports = new Map<number, number>();
  const assets = new Map<number, Endpoint>();
  for (const link of links) {
    for (const endpoint of [link.a, link.z]) {
      ports.set(endpoint.port_id, (ports.get(endpoint.port_id) ?? 0) + 1);
      assets.set(endpoint.asset_id, endpoint);
    }
  }
  const usable = links.filter(link => link.a.asset_id !== link.z.asset_id &&
    ports.get(link.a.port_id) === 1 && ports.get(link.z.port_id) === 1 &&
    Number.isSafeInteger(link.capacity_bps) && link.capacity_bps > 0);
  const ids = new Set(usable.map(link => link.id));
  return { assets, usable, ambiguous: links.filter(link => !ids.has(link.id)) };
}

export function samePair(l: Link, r: Link) {
  const a = l.a.asset_id, z = l.z.asset_id;
  return (a === r.a.asset_id && z === r.z.asset_id) || (a === r.z.asset_id && z === r.a.asset_id);
}

export function buildCircuits(usable: Link[], bundles: Bundle[], disabled: Set<number>, failure?: Failure): Circuit[] {
  const byId = new Map(usable.map(link => [link.id, link]));
  const assigned = new Set<number>();
  const result: Circuit[] = [];
  for (const bundle of bundles) {
    const ids = [...new Set(bundle.members)];
    const members = ids.map(id => byId.get(id));
    const primary = members[0];
    if (ids.length < 2 || members.some(link => !primary || !link || assigned.has(link.id) ||
        !samePair(primary, link) || primary.capacity_bps !== link.capacity_bps) || !primary)
      throw new Error('LACP exige membros distintos, nas mesmas duas unidades e com mesma capacidade.');
    ids.forEach(id => assigned.add(id));
    const surviving = members.filter((link): link is Link => Boolean(link && !disabled.has(link.id) &&
      !(failure && 'link' in failure && failure.link === link.id)));
    if (surviving.length && !(failure && 'circuit' in failure && failure.circuit === bundle.id))
      result.push({ id: bundle.id, label: bundle.label, a: primary.a.asset_id, z: primary.z.asset_id,
        capacity: surviving.length * primary.capacity_bps, members: surviving });
  }
  for (const link of usable) {
    const id = `link-${link.id}`;
    if (!assigned.has(link.id) && !disabled.has(link.id) &&
        !(failure && ('circuit' in failure ? failure.circuit === id : failure.link === link.id)))
      result.push({ id, label: link.code, a: link.a.asset_id, z: link.z.asset_id, capacity: link.capacity_bps, members: [link] });
  }
  return result;
}

function neighbors(circuits: Circuit[]) {
  const edges = new Map<number, Circuit[]>();
  for (const link of circuits) for (const node of [link.a, link.z]) {
    const incident = edges.get(node);
    if (incident) incident.push(link);
    else edges.set(node, [link]);
  }
  return edges;
}

export function other(link: Circuit, node: number) {
  if (link.a === node) return link.z;
  if (link.z === node) return link.a;
  return null;
}

export function reachable(circuits: Circuit[], starts: number[]): Set<number> {
  const edges = neighbors(circuits);
  const visited = new Set(starts);
  const queue = [...visited];
  for (let i = 0; i < queue.length; i++) {
    for (const link of edges.get(queue[i]) ?? []) {
      const downstream = other(link, queue[i]);
      if (downstream === null || visited.has(downstream)) continue;
      visited.add(downstream);
      queue.push(downstream);
    }
  }
  return visited;
}

export function outage(before: Circuit[], after: Circuit[], roots: number[], assets: Map<number, Endpoint>) {
  const initial = reachable(before, roots), final = reachable(after, roots);
  const sites = new Map<number, Site>();
  for (const id of initial) {
    const equipment = assets.get(id);
    if (!equipment || equipment.site_id == null) continue;
    const site = sites.get(equipment.site_id) ?? {
      id: equipment.site_id, code: equipment.site_code ?? String(equipment.site_id), remaining: 0, lost: 0,
    };
    if (final.has(id)) site.remaining++;
    else site.lost++;
    sites.set(site.id, site);
  }
  return { sites: [...sites.values()].filter(site => site.lost > 0).sort((a, b) => a.code.localeCompare(b.code, 'pt-BR')),
    lostAssets: [...initial].filter(id => !final.has(id)), unknownCount: assets.size - initial.size };
}

export function routeProgress(circuits: Circuit[], start: number, destination: number, route: string[]) {
  const index = new Map(circuits.map(link => [link.id, link]));
  const visited = new Set([start]);
  const links: Circuit[] = [];
  let end = start;
  for (const id of route) {
    const link = index.get(id);
    const next = link ? other(link, end) : null;
    if (!link || next === null || visited.has(next) || end === destination) break;
    links.push(link);
    visited.add(next);
    end = next;
  }
  return { links, end, complete: end === destination && links.length > 0,
    choices: end === destination ? [] : (neighbors(circuits).get(end) ?? []).filter(link => !visited.has(other(link, end)!)) };
}

export function parseGbps(value: string) {
  if (!/^\d{1,7}(?:\.\d{1,9})?$/.test(value.trim())) return null;
  const bps = Math.round(Number(value) * 1e9);
  return Number.isSafeInteger(bps) ? bps : null;
}

export function projection(links: Circuit[], baselines: Record<string, string>, demandGbps: string) {
  const demand = parseGbps(demandGbps);
  return links.map(link => {
    const baseline = parseGbps(baselines[link.id] ?? '');
    const projected = baseline !== null && demand !== null && Number.isSafeInteger(baseline + demand) ? baseline + demand : null;
    return { link, projected, utilization: projected !== null ? 100 * projected / link.capacity : null };
  });
}
