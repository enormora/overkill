import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    type CompositeAssertionReturn,
    type CompositeCheckBuilder,
    defineCompositeAssertion
} from '@overkill-dev/test/assert';

import { table, suite, test } from '@overkill-dev/test';

import type { RunResult } from '../../packages/engine/engine.entry-point.ts';
import type { FrozenMicrotestPolicy, FrozenRunCommand } from '../../packages/run/run.entry-point.ts';
import { mutationBoundaryFixtureSdk } from './support/mutation-boundary-fixture-sdk.ts';
import { createMutationExecution, mutationExecutionSdk, type MutationExecution } from './support/mutation-execution.ts';
import { engineUrl } from './support/stryker-fixture-modules.ts';

const { ConfigError, orchestrator } = mutationExecutionSdk;
const { createPlainOutputRenderer, createMutationSandbox, initializeMutationPolicy } = mutationBoundaryFixtureSdk;

type ProjectDirectories = { readonly originalRoot: string; readonly cwd: string; };
type ProcessModel = 'in-process' | 'supervised-process';
type RejectedImport = {
    readonly diagnostic: string;
    readonly protectedFile: string;
    readonly processModel: ProcessModel;
};
async function writeProtectedOriginals(originalRoot: string): Promise<void> {
    await writeFile(join(originalRoot, 'policy.mjs'), 'throw new Error("original configuration evaluated");');
    await writeFile(join(originalRoot, 'case.test.mjs'), 'throw new Error("original test evaluated");');
    await writeFile(
        join(originalRoot, 'subject.mjs'),
        `import {writeFile} from "node:fs/promises";
await writeFile(new URL("original-evaluated",import.meta.url),"evaluated");
throw new Error("original subject evaluated");`
    );
}

async function withProject(operation: (paths: ProjectDirectories) => Promise<void>): Promise<void> {
    const createdDirectory = await mkdtemp(join(tmpdir(), 'overkill-mutation-boundary-'));
    const directory = await realpath(createdDirectory);
    const originalRoot = join(directory, 'original');
    const cwd = join(originalRoot, '.stryker-tmp', 'sandbox');
    try {
        await mkdir(cwd, { recursive: true });
        await writeProtectedOriginals(originalRoot);
        await operation({ originalRoot, cwd });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

async function policyFor(paths: ProjectDirectories, targets: readonly string[]): Promise<FrozenMicrotestPolicy> {
    const sandbox = await createMutationSandbox({
        ...paths,
        fileDescriptions: Object.fromEntries(
            [ 'policy.mjs', 'case.test.mjs', 'subject.mjs' ].map(function describeFile(file) {
                return [ join(paths.originalRoot, file), { mutate: targets.includes(file) } ];
            })
        )
    });
    const controller = new AbortController();
    return await initializeMutationPolicy({
        cwd: paths.cwd,
        sandbox,
        settings: {
            freshState: false,
            artifactPersistence: 'off',
            seed: '42',
            configPath: join(paths.originalRoot, 'policy.mjs'),
            paths: [],
            profile: 'microtest'
        },
        signal: controller.signal
    });
}

async function writePolicy(cwd: string, processModel: ProcessModel): Promise<void> {
    await writeFile(
        join(cwd, 'policy.mjs'),
        `export const config = ${
            JSON.stringify({
                profiles: {
                    microtest: {
                        testFamily: 'microtest',
                        files: { include: [ 'case.test.mjs' ] },
                        execution: { processModel },
                        timeouts: { collectionMilliseconds: 10_000 }
                    }
                }
            })
        };`
    );
    await writeFile(join(cwd, 'case.test.mjs'), 'throw new Error("test imported during initialization");');
    await writeFile(join(cwd, 'subject.mjs'), 'export const value = 2;');
}

function invocation(policy: FrozenMicrotestPolicy): FrozenRunCommand {
    return {
        kind: 'frozen-policy',
        policy,
        reporting: { reporters: [], outputRenderer: createPlainOutputRenderer() },
        invocation: { seed: { value: 7n }, selection: { kind: 'all' } }
    } as const;
}

const rejectedCollectionChecks = function (
    check: CompositeCheckBuilder<'assert'>,
    result: RunResult,
    expected: RejectedImport
): CompositeAssertionReturn<'assert'> {
    const { diagnostic, protectedFile, processModel } = expected;
    const initialChecksBeforeNextAction = check.partialDeepEqual(result, {
        status: 'failed',
        summary: { passed: 0, planned: 0 }
    });
    if (
        diagnostic === 'Failed to load test module' &&
        processModel === 'supervised-process' &&
        result.runnerErrors.some(function permissionDenial(error) {
            return error.subtype === 'permission';
        })
    ) {
        const [ firstLoopCheck, ...remainingLoopChecks ] = result.runnerErrors.map(function (error) {
            return check.partialDeepEqual(error, {
                subtype: 'permission',
                attributedTo: null,
                attributedToWork: null,
                attributedToAttempt: null,
                cause: {
                    kind: 'node-permission-denial',
                    capability: 'fs-read',
                    permission: 'FileSystemRead',
                    resource: protectedFile
                }
            });
        });
        if (firstLoopCheck === undefined) {
            throw new Error('Expected at least one recorded check.');
        }
        const permissionChecks = check.group([ firstLoopCheck, ...remainingLoopChecks ]);
        return check.group([ initialChecksBeforeNextAction, permissionChecks ]);
    }
    const intermediateChecks = check.includes(
        result
            .runnerErrors
            .map(function boundaryFailure(error) {
                return error.message;
            })
            .join('\n'),
        diagnostic
    );
    return check.group(
        processModel === 'in-process'
            ? [
                initialChecksBeforeNextAction,
                intermediateChecks,
                check.true(result.runnerErrors.some(function originalNeverEvaluated(error) {
                    return error.cause instanceof Error && error.cause.message.includes('Module import escapes');
                }))
            ]
            : [ initialChecksBeforeNextAction, intermediateChecks ]
    );
};

type EscapingConfiguration = {
    readonly original: string;
    readonly configFile: string;
};

function escapingConfiguration(paths: ProjectDirectories): EscapingConfiguration {
    return { original: join(paths.originalRoot, 'subject.mjs'), configFile: join(paths.cwd, 'policy.mjs') };
}

function revalidationFailure(configFile: string, escapedFile: string): string {
    return `Frozen policy revalidation failed: ConfigError: Failed to load config file "${configFile}".: ` +
        `RunResolutionError: Module import escapes its boundary: ${escapedFile}`;
}

const assertRejectedImport = defineCompositeAssertion({
    name: 'rejected import',
    async assert(check, policy: FrozenMicrotestPolicy, diagnostic: string, protectedFile: string) {
        const { processModel } = policy.profile.execution;
        if (processModel === 'in-process' && diagnostic === 'Frozen policy revalidation failed') {
            const configFile = join(policy.projectRoot, 'policy.mjs');
            const initialChecksBeforeNextAction = await check.rejects(async function runEscapingImport() {
                await orchestrator.run(invocation(policy));
            }, { message: revalidationFailure(configFile, protectedFile) });
            return initialChecksBeforeNextAction;
        }
        const result = await orchestrator.run(invocation(policy));
        return rejectedCollectionChecks(check.annotated('rejected collection'), result, {
            processModel,
            diagnostic,
            protectedFile
        });
    }
});

const assertFreshImports = defineCompositeAssertion({
    name: 'fresh imports',
    async assert(check, paths: ProjectDirectories, execution: MutationExecution) {
        await writeFile(
            join(paths.cwd, 'case.test.mjs'),
            `
import { createTestCase } from ${JSON.stringify(engineUrl)};
import { value } from './subject.mjs';
export const testNode = createTestCase({
    annotations: {}, controls: {}, definitionLocations: [{kind:'unknown'}], title: 'sandboxed',
    body(scope) { scope.assert.equal(value, 2); return scope.assert.collect(); }
});
`
        );
        const result = await execution.run({ kind: 'all' });
        const initialChecks = check.equal(result.status, 'passed');
        const original = join(paths.originalRoot, 'subject.mjs');
        await writeFile(join(paths.cwd, 'case.test.mjs'), `import ${JSON.stringify(original)};`);
        return check.group([
            initialChecks,
            await check.rejects(async function rejectFreshTestEscape() {
                await execution.run({ kind: 'all' });
            }, { cause: { message: `Module import escapes its boundary: ${original}` } })
        ]);
    }
});

export const testNode = suite('mutation boundaries through the public runner', [
    test('fresh hosts enforce frozen configuration and sandbox import boundaries', async function (scope) {
        await withProject(async function assertFreshBoundaries(paths) {
            await writePolicy(paths.cwd, 'in-process');
            const policy = await policyFor(paths, [ 'subject.mjs' ]);
            const execution = createMutationExecution({ policy, seed: { value: 42n }, freshState: true });
            scope.cleanup(async function disposeFreshExecution() {
                await execution.dispose();
            });
            await scope.assert(assertFreshImports, paths, execution);
            const { original, configFile } = escapingConfiguration(paths);
            await writeFile(configFile, `import ${JSON.stringify(original)}; export const config = {};`);
            await scope.assert.rejects(async function rejectFreshConfigEscape() {
                await execution.run({ kind: 'all' });
            }, { message: revalidationFailure(configFile, original) });
            const files = await readdir(paths.originalRoot);
            scope.assert.false(files.includes('original-evaluated'));
        });
        return scope.assert.collect();
    }),
    test(
        'rejects protected targets before importing tests and accepts production targets',
        async function (scope) {
            await withProject(async function assertProtectedTargets(paths) {
                await writePolicy(paths.cwd, 'in-process');
                const protectedTargets = [
                    { file: 'policy.mjs', role: 'configuration' },
                    { file: 'case.test.mjs', role: 'test definitions' }
                ];
                for (const { file, role } of protectedTargets) {
                    await scope.assert.rejects(async function initializeProtectedTarget() {
                        await policyFor(paths, [ file ]);
                    }, { type: ConfigError, message: `Exclude ${role} from Stryker mutate: ${file}` });
                }
                const policy = await policyFor(paths, [ 'subject.mjs' ]);
                scope.assert.equal(policy.projectRoot, paths.cwd);
                scope.assert.deepEqual(
                    policy.files.map(function origin(file) {
                        return file.file;
                    }),
                    [ 'case.test.mjs' ]
                );
                scope.assert.equal(
                    policy.source.kind === 'config-file' ? policy.source.resolvedPath : null,
                    join(paths.cwd, 'policy.mjs')
                );
            });
            return scope.assert.collect();
        }
    ),
    test(
        'preserves relative file identities across sandbox names and replacement policies',
        async function (scope) {
            await withProject(async function assertReplacementIdentity(paths) {
                await writePolicy(paths.cwd, 'in-process');
                const policy = await policyFor(paths, [ 'subject.mjs' ]);
                const other = join(paths.originalRoot, '.stryker-tmp', 'replacement');
                await mkdir(other);
                await writePolicy(other, 'in-process');
                const replacement = await policyFor({ ...paths, cwd: other }, [ 'subject.mjs' ]);
                scope.assert.deepEqual(
                    replacement.files.map(function origin(file) {
                        return file.file;
                    }),
                    policy.files.map(function origin(file) {
                        return file.file;
                    })
                );
                scope.assert.notEqual(replacement.files[0].href, policy.files[0].href);
            });
            return scope.assert.collect();
        }
    ),
    test(
        'rejects original config dependencies, symlinks, and missing sandbox copies',
        async function (scope) {
            await withProject(async function assertConfigurationEscapes(paths) {
                await writePolicy(paths.cwd, 'in-process');
                const { original, configFile } = escapingConfiguration(paths);
                const loadFailure = `Failed to load config file "${configFile}".`;
                for (const dependency of [ original, './linked.mjs' ]) {
                    if (dependency === './linked.mjs') {
                        await symlink(original, join(paths.cwd, 'linked.mjs'));
                    }
                    await writeFile(configFile, `import ${JSON.stringify(dependency)}; export const config = {};`);
                    await scope.assert.rejects(async function loadEscapingConfiguration() {
                        await policyFor(paths, []);
                    }, {
                        type: ConfigError,
                        message: loadFailure,
                        cause: { message: `Module import escapes its boundary: ${original}` }
                    });
                }
                await rm(configFile);
                await scope.assert.rejects(async function loadMissingCopy() {
                    await policyFor(paths, []);
                }, { type: ConfigError, message: loadFailure });
            });
            return scope.assert.collect();
        }
    ),
    table({
        title: 'executes sandbox copies through the frozen public runner',
        cases: ([ 'in-process', 'supervised-process' ] as const).flatMap(function processModelTests(processModel) {
            return { processModel };
        }),
        caseTitle({ processModel }) {
            return [ processModel ].map(String).join(', ');
        },
        async test(scope) {
            const { processModel } = scope.parameters;

            await withProject(async function assertSandboxExecution(paths) {
                await writePolicy(paths.cwd, processModel);
                const policy = await policyFor(paths, [ 'subject.mjs' ]);
                await writeFile(
                    join(paths.cwd, 'case.test.mjs'),
                    `
import { createTestCase } from ${JSON.stringify(engineUrl)};
import { value } from './subject.mjs';
export const testNode = createTestCase({title:'sandbox case',annotations:{},controls:{},
definitionLocations:[{kind:'unknown'}],body(scope){scope.assert.equal(value,2);return scope.assert.collect();}});
`
                );
                const result = await orchestrator.run(invocation(policy));
                scope.assert.equal(result.summary.passed, 1);
                scope.assert.deepEqual(result.runnerErrors, []);
                scope.assert.equal(result.perTest[0]?.id.file, 'case.test.mjs');
            });
            return scope.assert.collect();
        }
    }),
    table({
        title: 'rejects original dependencies',
        cases: ([ 'in-process', 'supervised-process' ] as const).flatMap(function processModelTests(processModel) {
            return [ 'policy.mjs', 'case.test.mjs' ].map(function escapingModule(file) {
                return { processModel, file };
            });
        }),
        caseTitle({ processModel, file }) {
            return [ processModel, file ].map(String).join(', ');
        },
        async test(scope) {
            const { processModel, file } = scope.parameters;

            await withProject(async function assertEscapingDependency(paths) {
                await writePolicy(paths.cwd, processModel);
                const policy = await policyFor(paths, []);
                await writeFile(
                    join(paths.cwd, file),
                    `import ${JSON.stringify(join(paths.originalRoot, 'subject.mjs'))};`
                );
                await scope.assert(
                    assertRejectedImport,
                    policy,
                    file === 'policy.mjs'
                        ? 'Frozen policy revalidation failed'
                        : 'Failed to load test module',
                    join(paths.originalRoot, 'subject.mjs')
                );
                const originalFiles = await readdir(paths.originalRoot);
                scope.assert.false(originalFiles.includes('original-evaluated'));
            });
            return scope.assert.collect();
        }
    })
]);
