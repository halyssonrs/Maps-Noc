import { buildCircuits, parseGbps, reviewTopology, routeProgress, type Bundle, type Link } from './backboneScenario';

export type Direction = 'a-z' | 'z-a';
export type ScenarioState = {
  bundles: Bundle[]; disabled: number[]; primary: string; secondary: string; failed: string; route: string[];
  direction: Direction; demand: Record<Direction, string>; baselines: Record<Direction, Record<string, string>>;
};

export const scenarioFileLimit = 2 * 1024 * 1024;

function signature(links: Link[]) {
  return JSON.stringify([...links].sort((a, b) => a.id - b.id).map(row => [row.id, row.capacity_bps,
    row.a.port_id, row.a.asset_id, row.a.site_id, row.z.port_id, row.z.asset_id, row.z.site_id]));
}

export function writeScenario(links: Link[], scenario: ScenarioState) {
  return JSON.stringify({ version: 1, topology: signature(links), scenario });
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function identifiers(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(item => Number.isSafeInteger(item) && item > 0) && new Set(value).size === value.length;
}
function rate(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || parseGbps(value) !== null);
}

export function readScenario(text: string, links: Link[]): ScenarioState {
  function invalid(): never { throw new Error('Cenário inválido ou incompatível com os enlaces carregados.'); }
  if (text.length > scenarioFileLimit) invalid();
  const data: unknown = JSON.parse(text);
  if (!object(data) || data.version !== 1 || data.topology !== signature(links) || !object(data.scenario)) return invalid();
  const { disabled, bundles, primary, secondary, failed, route, direction, demand, baselines } = data.scenario;
  const { usable, assets } = reviewTopology(links), known = new Set(usable.map(link => link.id));
  const node = (id: unknown): id is string => typeof id === 'string' && (id === '' || assets.has(Number(id)) && String(Number(id)) === id);
  if (!identifiers(disabled) || disabled.some(id => !known.has(id)) || !Array.isArray(bundles) ||
      bundles.length > Math.floor(usable.length / 2) || !node(primary) || !node(secondary) ||
      (primary && primary === secondary) || typeof failed !== 'string' ||
      !Array.isArray(route) || route.length > assets.size || !route.every(id => typeof id === 'string') ||
      (direction !== 'a-z' && direction !== 'z-a') || !object(demand) || !object(baselines)) return invalid();
  const groups: Bundle[] = [];
  for (const bundle of bundles) {
    if (!object(bundle) || !identifiers(bundle.members) || bundle.members.length < 2 || bundle.members.some(id => !known.has(id)) ||
        bundle.id !== `lacp-${bundle.members.join('-')}` || typeof bundle.label !== 'string' ||
        !bundle.label.trim() || bundle.label.length > 60) return invalid();
    groups.push({ id: bundle.id, label: bundle.label, members: bundle.members });
  }

  const mask = new Set(disabled), before = buildCircuits(usable, groups, mask);
  const member = failed.startsWith('member:') ? Number(failed.slice(7)) : null;
  const circuit = before.find(item => item.id === failed || (member !== null && item.id.startsWith('lacp-') &&
    failed === `member:${member}` && item.members.some(link => link.id === member)));
  if (failed && !circuit || route.length && !circuit) return invalid();
  if (circuit) {
    const surviving = buildCircuits(usable, groups, mask, member === null ? { circuit: circuit.id } : { link: member });
    const checked = routeProgress(surviving, circuit.a, circuit.z, route);
    if (checked.links.length !== route.length) return invalid();
  }

  const circuitIds = new Set(before.map(item => item.id));
  function baselineFor(key: Direction) {
    const row = (baselines as Record<string, unknown>)[key];
    if (!object(row)) return invalid();
    const values: Record<string, string> = {};
    for (const [id, value] of Object.entries(row)) {
      if (!circuitIds.has(id) || !rate(value)) return invalid();
      values[id] = value;
    }
    return values;
  }
  if (!rate(demand['a-z']) || !rate(demand['z-a'])) return invalid();
  return { bundles: groups, disabled, primary, secondary, failed, route, direction,
    demand: { 'a-z': demand['a-z'], 'z-a': demand['z-a'] },
    baselines: { 'a-z': baselineFor('a-z'), 'z-a': baselineFor('z-a') } };
}
