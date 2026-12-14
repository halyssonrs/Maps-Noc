import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createServer } from 'vite';

const count = 12_000;
const point = i => ({ type: 'Point', coordinates: [-38.1 + i / 1e6, -4.5] });
const fields = i => ({ id: i, code: `FICTICIO-${i}`, name: 'Sintético', geometry: point(i) });
const inventory = {
  sites: [], assets: Array.from({ length: 2500 }, (_, i) => ({ ...fields(i), kind: i % 2 ? 'pole' : 'cto' })),
  customers: Array.from({ length: count }, (_, i) => fields(i)), fibers: [], cables: [], backbone: [],
};
const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { networkFrom } = await server.ssrLoadModule('/src/inventory.ts');
  const round = include => {
    const start = performance.now();
    const result = networkFrom(inventory, undefined, undefined, include);
    const after = performance.now();
    assert.equal(result.nodes.length, inventory.assets.length + (include ? count : 0));
    return after - start;
  };
  for (let i = 0; i < 20; i++) { round(true); round(false); }
  const [baseline, optimized] = [[], []];
  for (let i = 0; i < 100; i++) {
    baseline.push(round(true)); optimized.push(round(false));
  }
  const median = values => Number(values.sort((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(3));
  console.log(JSON.stringify({
    syntheticCustomers: count, syntheticAssets: inventory.assets.length, rounds: 100,
    medianMsAllProjected: median(baseline), medianMsHiddenCustomersSkipped: median(optimized),
  }));
} finally {
  await server.close();
}
