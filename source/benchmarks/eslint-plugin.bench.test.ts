import { TSESLint } from '@typescript-eslint/utils';
import {
    benchmark,
    calibratedMeasurement,
    cpuCalibration,
    wallClockMeasurement,
    workload
} from '@overkill-dev/test/bench';
import { overkillPlugin } from '../packages/eslint-plugin/eslint-plugin.entry-point.ts';
import { eslintTypeScriptParser as parser } from '../test-support/eslint-typescript-parser.ts';
import { performanceOptions } from '../test-support/performance/performance-policy.ts';

const groupCount = 12;
const microsecondsPerMillisecond = 1000;

function straightLineGroup(index: number): string {
    return `
        suite('group ${index}', [
            test('reads the stored order ${index}', (scope) => {
                const order = { id: 'order-${index}', lines: [ { sku: 'a', amount: ${index} } ], total: ${index} };
                const store = createStore([ order ]);
                const stored = store.read(order.id);
                scope.assert.deepEqual(stored, { id: 'order-${index}', lines: [ { sku: 'a', amount: ${index} } ] });
                return scope.assert.collect();
            }),
            test('rejects the missing order ${index}', async (scope) => {
                const store = createStore([]);
                await scope.assert.rejects(async () => {
                    await store.load('order-${index}');
                }, { message: 'Missing order ${index}' });
                return scope.assert.collect();
            }),
            table('totals of group ${index}', [
                { title: 'empty', amounts: [], expected: 0 },
                { title: 'filled', amounts: [ 1, ${index} ], expected: ${index + 1} }
            ], (scope, { amounts, expected }) => {
                scope.assert.equal(sumAmounts(amounts), expected);
                return scope.assert.collect();
            })
        ])
    `;
}

function branchingGroup(index: number): string {
    return `
        suite('group ${index}', [
            test('retries the request ${index}', async (scope) => {
                const attempts = [];
                let remaining = ${index + 2};
                while (remaining > 0) {
                    try {
                        const response = await request({ attempt: remaining, retry: remaining > 1 });
                        attempts.push(response?.status ?? 'unknown');
                    } catch (error) {
                        attempts.push(error instanceof Error ? error.message : 'failure');
                    } finally {
                        remaining -= 1;
                    }
                }
                scope.assert.deepEqual(attempts, [ 'failure ${index}', 'ready' ]);
                return scope.assert.collect();
            }),
            test('groups the events ${index}', (scope) => {
                const groups = { open: [], closed: [] };
                for (const event of createEvents(${index})) {
                    if (event.kind === 'open' || event.kind === 'reopen') {
                        groups.open.push(event.id);
                    } else if (event.kind === 'closed') {
                        groups.closed.push(event.id);
                    }
                }
                scope.assert.deepEqual(groups, { open: [ ${index} ], closed: [] });
                return scope.assert.collect();
            })
        ])
    `;
}

function suiteSource(group: (index: number) => string): string {
    const groups = Array.from({ length: groupCount }, function createGroup(_entry, index) {
        return group(index);
    });
    return `
        import { suite, table, test } from '@overkill-dev/test';
        import { createEvents, createStore, request, sumAmounts } from './orders.ts';
        export const testNode = suite('orders', [ ${groups.join(',')} ]);
    `;
}

const sources = {
    'straight-line cases': suiteSource(straightLineGroup),
    'branching cases': suiteSource(branchingGroup)
} as const;

const rules: TSESLint.FlatConfig.Rules = {
    ...Object.fromEntries(
        Object.keys(overkillPlugin.rules).map(function enableRule(name) {
            return [ `overkill/${name}`, 'error' as const ];
        })
    ),
    'overkill/consistent-run-if-main': [ 'error', 'never' ]
};

const lintConfig: TSESLint.FlatConfig.Config = {
    files: [ '**/*.ts' ],
    languageOptions: { parser },
    plugins: { overkill: overkillPlugin },
    rules
};

function sumRuleMicroseconds(result: Readonly<TSESLint.ESLint.LintResult>): number {
    const timings = Object.values(result.stats?.times.passes[0]?.rules ?? {});
    if (timings.length !== Object.keys(rules).length) {
        throw new Error(`Expected a timing for every plugin rule, received ${timings.length}.`);
    }
    return timings.reduce(function addRule(total, timing) {
        return total + timing.total * microsecondsPerMillisecond;
    }, 0);
}

export const testNode = benchmark('linting a test file with every plugin rule', {
    kind: 'runtime',
    workloads: [
        workload('straight-line cases', { shape: 'straight-line cases' }),
        workload('branching cases', { shape: 'branching cases' })
    ],
    measurement: calibratedMeasurement(wallClockMeasurement(), {
        ruleMicroseconds: { calibration: cpuCalibration(), scaling: 'proportional' }
    }),
    async measure({ sample, workload: input }) {
        const source = sources[input.parameters.shape];
        const eslint = new TSESLint.ESLint({ overrideConfigFile: true, overrideConfig: [ lintConfig ], stats: true });
        const measured = await sample.measure(async function lintFixture() {
            return eslint.lintText(source, { filePath: 'fixture.test.ts' });
        });
        const [ result ] = measured.value;
        if (result === undefined || result.messages.length > 0) {
            throw new Error(`Expected valid benchmark input: ${JSON.stringify(result?.messages)}`);
        }
        return { ruleMicroseconds: sumRuleMicroseconds(result) };
    },
    diagnosticMetrics: [],
    budgets: {
        'straight-line cases': { ruleMicroseconds: { maximum: 25 } },
        'branching cases': { ruleMicroseconds: { maximum: 75 } }
    }
}, performanceOptions);
