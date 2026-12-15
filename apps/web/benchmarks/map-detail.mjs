import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const { networkDiff, nodesInViewport, stableNetworkScope } = await server.ssrLoadModule('/src/mapPerformance.ts');
  const scope = assets => ({ sites: new Set([1]), assets: new Set(assets), customers: new Set(), cables: new Set(), backbone: new Set([2]) });
  const scope1 = scope([1,2]), later = scope([2,1]), changed = scope([1,3]);
  assert.equal(stableNetworkScope(scope1,later),scope1);
  assert.equal(stableNetworkScope(scope1,changed),changed);
  assert.equal(stableNetworkScope(scope1,null),null);
  const nodes = Array.from({ length: 12_000 }, (_, i) => ({
    type:'Feature', id:`asset:${i}`, properties:{kind:'ont', name:`ONU-DEMO-${i}`, detail:'Sintético', operational_status:'online'},
    geometry:{type:'Point',coordinates:[-46.61 + Math.floor(i / 1200) * .12 + (i % 20) * .00004, -23.55 + (i % 60) * .00003]},
  }));
  const bounds = {west:-46.613, east:-46.604, south:-23.554,north:-23.544};
  const detailed = nodesInViewport(nodes,bounds);
  const updated = [...detailed];
  updated[0] = {...updated[0],properties:{...updated[0].properties,operational_status:'offline'}};
  const diff = networkDiff(detailed, updated);
  assert.equal(detailed.length,1200);
  assert.deepEqual(networkDiff(nodes,nodes),{add:[],remove:[],update:[]});
  assert.equal(diff.update.length,1);
  assert.equal(diff.update[0].newGeometry,undefined);
  assert.equal(diff.add.length,0);
  assert.equal(diff.remove.length,0);
  const bytes = value => Buffer.byteLength(JSON.stringify(value));
  console.log(JSON.stringify({ markers: nodes.length, detailedMarkers:detailed.length,
    fullBytes:bytes({type:'FeatureCollection',features:nodes}),
    detailedBytes:bytes({type:'FeatureCollection',features:detailed}),
    oneStatusDeltaBytes:bytes(diff) }, null, 2));
} finally { await server.close(); }
