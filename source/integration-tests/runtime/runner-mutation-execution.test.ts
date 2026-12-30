import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { table, suite, test, type TestScope } from '@overkill-dev/test';

import { createMutationRunCommand } from '../../packages/stryker-runner/mutation-execution-policy.ts';
import { engineUrl } from './support/stryker-fixture-modules.ts';
import { createMutationExecution, mutationExecutionSdk, type MutationExecution } from './support/mutation-execution.ts';

const { normalizeConfig, orchestrator } = mutationExecutionSdk;
const all = { kind: 'all' } as const;
const processModels = [ 'in-process', 'supervised-process' ] as const;
const executionModes = processModels.flatMap(function processModes(processModel) {
    return [ false, true ].map(function stateModes(freshState) {
        return { processModel, freshState };
    });
});
type ProcessModel = typeof processModels[number];
type ExecutionProject = { readonly cwd: string; readonly execution: MutationExecution; };

async function writeExecutionModules(cwd: string, source: string): Promise<void> {
    await writeFile(join(cwd, 'case.test.mjs'), source);
    await writeFile(
        join(cwd, 'state.mjs'),
        `
let active = 0;
let executions = 0;
export function enter() { return ++active; }
export function leave() { active--; }
export function nextExecution() { return ++executions; }
`
    );
    await writeFile(join(cwd, 'mutable.cjs'), 'exports.next = () => ++exports.count; exports.count = 0;');
    await writeFile(join(cwd, 'nested.mjs'), "import state from './mutable.cjs'; export const next = state.next;");
}

async function createExecutionProject(
    cleanup: TestScope['cleanup'],
    processModel: ProcessModel,
    freshState: boolean,
    source: string
): Promise<ExecutionProject> {
    const createdDirectory = await mkdtemp(join(tmpdir(), 'overkill-mutation-execution-'));
    const cwd = await realpath(createdDirectory);
    cleanup(async function removeProject() {
        await rm(cwd, { recursive: true, force: true });
    });
    await writeExecutionModules(cwd, source);
    const policy = await orchestrator.freezePolicy({
        moduleBoundary: null,
        source: { kind: 'memory' },
        command: createMutationRunCommand({
            cwd,
            profile: 'microtest',
            config: normalizeConfig({
                profiles: {
                    microtest: {
                        testFamily: 'microtest',
                        files: { include: [ 'case.test.mjs' ] },
                        execution: { processModel, scheduling: 'concurrent' },
                        timeouts: { collectionMilliseconds: 30_000 }
                    }
                }
            })
        })
    });
    const execution = createMutationExecution({ policy, seed: { value: 42n }, freshState });
    cleanup(async function disposeExecution() {
        await execution.dispose();
    });
    return { cwd, execution };
}

function serialCases(processModel: ProcessModel, freshState: boolean): string {
    return `
import { createSuite, createTestCase } from ${JSON.stringify(engineUrl)};
import { enter, leave, nextExecution } from './state.mjs';
import { next } from './nested.mjs';
globalThis.mutationExecutions = 0;
const metadata = { annotations: {}, controls: {}, definitionLocations: [{kind:'unknown'}] };
export const testNode = createSuite({ ...metadata, title: 'serial cases', children:
    [0, 1, 2].map(index => createTestCase({ ...metadata, title: 'case ' + index,
        async body(scope) {
            scope.cleanup(leave);
            scope.assert.equal(enter(), 1);
            scope.assert.equal(process.pid === ${process.pid}, ${processModel === 'in-process' && !freshState});
            scope.assert.equal(process.execArgv.includes('--permission'), ${processModel === 'supervised-process'});
            scope.assert.equal(process.ppid === ${process.pid}, ${processModel !== 'in-process' || freshState});
            if (index === 0) {
                scope.assert.equal(nextExecution(), 1);
                scope.assert.equal(next(), 1);
                scope.assert.equal(++globalThis.mutationExecutions, 1);
            }
            await Promise.resolve();
            return scope.assert.collect();
        }
    }))
});
`;
}

export const testNode = suite('configured mutation process models', [
    table({
        title: 'preserves isolation, serial cases, and selection',
        cases: executionModes,
        caseTitle({ processModel, freshState }) {
            return `${processModel}, ${freshState}`;
        },
        async test(scope) {
            const { processModel, freshState } = scope.parameters;

            const require: typeof scope.require = scope.require;

            const { execution } = await createExecutionProject(
                scope.cleanup,
                processModel,
                freshState,
                serialCases(processModel, freshState)
            );
            const first = await execution.run(all);
            const selected = first.perTest.find(function secondCase(result) {
                return result.id.title === 'case 1';
            });
            require.defined(selected);
            const narrowed = await execution.run({
                kind: 'filter',
                filter: { kind: 'case-id', id: selected.id }
            });
            const repeated = await execution.run(all);
            scope.assert.deepEqual(
                {
                    statuses: [ first.status, narrowed.status, repeated.status ],
                    executed: [ first.perTest.length, narrowed.perTest.length, repeated.perTest.length ],
                    errors: [ first.runnerErrors, narrowed.runnerErrors, repeated.runnerErrors ],
                    repeatedFailures: repeated.summary.failed
                },
                {
                    statuses: [
                        'passed',
                        'passed',
                        processModel === 'in-process' && !freshState ? 'failed' : 'passed'
                    ],
                    executed: [ 3, 1, 3 ],
                    errors: [ [], [], [] ],
                    repeatedFailures: processModel === 'in-process' && !freshState ? 1 : 0
                },
                { message: JSON.stringify({ first, repeated }) }
            );
            return scope.assert.collect();
        }
    }),
    test('construction defers imports and a failed collection remains cached', async function (scope) {
        const { cwd, execution } = await createExecutionProject(
            scope.cleanup,
            'in-process',
            false,
            'throw new Error("collection sentinel");'
        );
        await scope.assert.rejects(async function rejectFirstCollection() {
            return await execution.run(all);
        }, { cause: { message: 'collection sentinel' } });
        await writeFile(join(cwd, 'case.test.mjs'), serialCases('in-process', false));
        await scope.assert.rejects(async function retainCollectionFailure() {
            return await execution.run(all);
        }, { cause: { message: 'collection sentinel' } });
        return scope.assert.collect();
    }),
    test('disposal closes invocation admission and cancels active execution', async function (scope) {
        const { execution } = await createExecutionProject(
            scope.cleanup,
            'in-process',
            false,
            serialCases('in-process', false)
        );
        const running = execution.run(all);
        await scope.assert.rejects(async function rejectConcurrentInvocation() {
            return await execution.run(all);
        }, { message: 'A mutation invocation is already running.' });
        const disposal = execution.dispose();
        await scope.assert.rejects(async function rejectDisposedInvocation() {
            return await execution.run(all);
        }, { message: 'Mutation execution has been disposed.' });
        await scope.assert.rejects(async function cancelledInvocation() {
            await running;
        }, { name: 'AbortError' });
        await disposal;
        await execution.dispose();
        return scope.assert.collect();
    }),
    test('fresh collection failures do not poison subsequent invocations', async function (scope) {
        const { cwd, execution } = await createExecutionProject(
            scope.cleanup,
            'in-process',
            true,
            'throw new Error("fresh collection sentinel");'
        );
        await scope.assert.rejects(async function failCollection() {
            return await execution.run(all);
        }, { cause: { message: 'fresh collection sentinel' } });
        await writeFile(join(cwd, 'case.test.mjs'), serialCases('in-process', true));
        const first = await execution.run(all);
        const second = await execution.run(all);
        scope.assert.deepEqual([ first.status, second.status ], [ 'passed', 'passed' ]);
        return scope.assert.collect();
    }),
    table({
        title: 'exposes documented cache behavior after source changes',
        cases: [ false, true ],
        caseTitle: String,
        async test(scope) {
            const freshState = scope.parameters;

            const source = `
import { createTestCase } from ${JSON.stringify(engineUrl)};
import { value } from './subject.mjs';
const cached = value;
export const testNode = createTestCase({
    annotations: {}, controls: {}, definitionLocations: [{kind:'unknown'}], title: 'cached production value',
    body(scope) { scope.assert.equal(cached, 2); return scope.assert.collect(); }
});
`;
            const { cwd, execution } = await createExecutionProject(scope.cleanup, 'in-process', freshState, source);
            await writeFile(join(cwd, 'subject.mjs'), 'export const value = 2;');
            const first = await execution.run(all);
            await writeFile(join(cwd, 'subject.mjs'), 'export const value = 3;');
            const mutated = await execution.run(all);
            scope.assert.deepEqual({
                statuses: [ first.status, mutated.status ],
                failures: mutated.summary.failed,
                errors: mutated.runnerErrors
            }, {
                statuses: [ 'passed', freshState ? 'failed' : 'passed' ],
                failures: freshState ? 1 : 0,
                errors: []
            });
            return scope.assert.collect();
        }
    }),
    test('fresh hosts reject native exit without a result', async function (scope) {
        const { execution } = await createExecutionProject(scope.cleanup, 'in-process', true, 'process.exit(0);');
        await scope.assert.rejects(async function exitBeforeResult() {
            return await execution.run(all);
        }, { message: 'Execution host exited without a result (1, null).' });
        return scope.assert.collect();
    }),
    test('fresh disposal interrupts collection and reaps the invocation host', async function (scope) {
        const { execution } = await createExecutionProject(
            scope.cleanup,
            'in-process',
            true,
            'await new Promise(() => {});'
        );
        const running = execution.run(all);
        const rejection = scope.assert.rejects(async function interruptCollection() {
            return await running;
        }, { name: 'AbortError' });
        await execution.dispose();
        await rejection;
        await execution.dispose();
        await scope.assert.rejects(async function rejectDisposedInvocation() {
            return await execution.run(all);
        }, { message: 'Mutation execution has been disposed.' });
        return scope.assert.collect();
    }),
    test('supervised disposal interrupts collection and awaits the owned child', async function (scope) {
        const { execution } = await createExecutionProject(
            scope.cleanup,
            'supervised-process',
            false,
            'await new Promise(() => {});'
        );
        const running = execution.run(all);
        const rejection = scope.assert.rejects(async function interruptCollection() {
            return await running;
        }, { name: 'AbortError' });
        await execution.dispose();
        await rejection;
        return scope.assert.collect();
    })
]);
