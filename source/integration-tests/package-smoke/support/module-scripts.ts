export const moduleBenchmarkScript = `
import { writeFileSync } from 'node:fs';
const coldSmokeModule = new URL('./cold-smoke.cjs', import.meta.url);
writeFileSync(coldSmokeModule, 'module.exports = () => { throw new Error("export invoked"); };');
const coldSmokeNode = bench.moduleBenchmark({
    title: 'cold package import',
    timeline: {maximumEvents: 64},
    lifecycle: {...bench.freshProcessLifecyclePolicy, warmupSamples: 0},
    sampling: {...bench.freshProcessSamplingPolicy, minimumSamples: 2, maximumSamples: 2},
    async run(context) {
        context.timeline.mark('packed import');
        const imported = await context.measure({kind: 'import', url: coldSmokeModule});
        return imported.metrics;
    },
    budgets: {durationMicroseconds: {maximum: 5000000, statistic: {kind: 'observed-maximum'}}}
});
const coldSmokeResult = await execute(createTestPlan(createRoot({
    annotations: {}, controls: {}, title: 'cold imports', children: [coldSmokeNode]
})));
assert.equal(coldSmokeResult.summary.passed, 1);
assert.deepEqual(coldSmokeResult.runnerErrors, []);
assert.equal(coldSmokeResult.perTest[0].benchmark.samples, 2);
`;
