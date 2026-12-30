import { suite, test } from '@overkill-dev/test';

import { schemaIssueMessage } from '../../../test-support/schema-issue-message.ts';
import { createMutationRunCommand } from '../../../packages/stryker-runner/mutation-execution-policy.ts';
import { defaultRunEngine } from '../../../run/default-run-engine.ts';
import { policyBaselineCommand } from '../../../run/frozen-run-policy.ts';
import { createSupervisedRunCommand } from '../../../run/run-isolated-command.ts';
import { frozenSupervisedCommandSchema } from '../../../run/frozen-supervised-command-schema.ts';
import { normalizeConfig } from '../../../packages/run/config.entry-point.ts';
import { orchestrator, parseFrozenMicrotestPolicy, type RunCommand } from '../../../packages/run/run.entry-point.ts';

const file = 'source/integration-tests/runtime/fixtures/throws-on-import.test.ts';

function command(): RunCommand {
    return createMutationRunCommand({
        cwd: process.cwd(),
        profile: 'unit',
        config: normalizeConfig({ profiles: { unit: { testFamily: 'microtest', files: { include: [ file ] } } } })
    });
}

export const testNode = suite('frozen microtest policy', [
    test('transports the invocation seed independently of frozen policy', async function (scope) {
        const policy = await orchestrator.freezePolicy({
            moduleBoundary: null,
            command: command(),
            source: { kind: 'memory' }
        });
        const baseline = policyBaselineCommand(policy);
        const invocation = { ...baseline, request: { ...baseline.request, seed: { value: 42n } } };
        const input = createSupervisedRunCommand(
            invocation,
            {
                ...policy.profile,
                reporters: null,
                baselines: { adapters: [], directory: 'test-baselines', snapshots: false, stale: 'fail' }
            },
            policy.files,
            { projectRoot: process.cwd(), source: { kind: 'frozen-policy', policy }, normalization: null }
        );
        const validated = frozenSupervisedCommandSchema.parse(input);
        scope.assert.equal(validated.seed, '42');
        scope.assert.false(Object.hasOwn(policy.request, 'seed'));
        return scope.assert.collect();
    }),
    test('freezes discovery without importing tests or a custom engine', async function (scope) {
        const engineModule = new URL('../../../run/absent-engine.ts', import.meta.url);
        const input = {
            ...command(),
            engine: {
                kind: 'module',
                moduleUrl: engineModule.href,
                exportName: 'engine',
                exportKind: 'value'
            }
        } as const;
        const policy = await orchestrator.freezePolicy({
            moduleBoundary: null,
            command: input,
            source: { kind: 'memory' }
        });
        scope.assert.deepEqual(
            policy.files.map(function discoveredFile(descriptor) {
                return descriptor.file;
            }),
            [ file ]
        );
        scope.assert.equal(Object.hasOwn(policy.request, 'seed'), false);
        scope.assert.equal(Object.hasOwn(policy.profile, 'reporters'), false);
        scope.assert.equal(Object.isFrozen(policy.profile.execution), true);
        const serialized = JSON.stringify(policy);
        scope.assert.deepEqual(parseFrozenMicrotestPolicy(JSON.parse(serialized)), policy);
        return scope.assert.collect();
    }),
    test('decodes policies written before the merge intent field existed', async function (scope) {
        const policy = await orchestrator.freezePolicy({
            moduleBoundary: null,
            command: command(),
            source: { kind: 'memory' }
        });
        const { recordForMerge: _recordForMerge, ...legacyRequest } = policy.request;
        scope.assert.deepEqual(parseFrozenMicrotestPolicy({ ...policy, request: legacyRequest }), policy);
        return scope.assert.collect();
    }),
    test('rejects malformed and conflicting discovery descriptors', async function (scope) {
        const policy = await orchestrator.freezePolicy({
            moduleBoundary: null,
            command: command(),
            source: { kind: 'memory' }
        });
        const [ descriptor ] = policy.files;
        const missingDescriptor = schemaIssueMessage([
            {
                expected: 'object',
                code: 'invalid_type',
                path: [ 'files', 0 ],
                message: 'Invalid input: expected object, received undefined'
            }
        ]);
        for (
            const [ files, matcher ] of [
                [ [], { message: missingDescriptor } ],
                [ [ descriptor, descriptor ], {
                    message: `Duplicate frozen discovery descriptor: ${descriptor.file}`
                } ],
                [
                    [ { ...descriptor, path: '/outside.test.ts' } ],
                    { message: `Invalid frozen discovery descriptor: ${descriptor.file}` }
                ],
                [
                    [ { ...descriptor, href: 'file:///outside.test.ts' } ],
                    { message: `Invalid frozen discovery descriptor: ${descriptor.file}` }
                ],
                [
                    [ { ...descriptor, file: '../outside.test.ts' } ],
                    { message: 'Invalid frozen discovery descriptor: ../outside.test.ts' }
                ],
                [
                    [ { ...descriptor, file: descriptor.path } ],
                    { message: `Invalid frozen discovery descriptor: ${descriptor.path}` }
                ],
                [
                    [ { ...descriptor, fileSet: 'absent' } ],
                    { message: `Invalid frozen file-set ownership: ${descriptor.file}` }
                ]
            ] as const
        ) {
            scope.assert.throws(function rejectDescriptor() {
                parseFrozenMicrotestPolicy({ ...policy, files });
            }, matcher);
        }
        scope.assert.throws(function rejectExtraPolicy() {
            parseFrozenMicrotestPolicy({ ...policy, retry: true });
        }, {
            message: schemaIssueMessage([ {
                code: 'unrecognized_keys',
                keys: [ 'retry' ],
                path: [],
                message: 'Unrecognized key: "retry"'
            } ])
        });
        return scope.assert.collect();
    }),
    test('rejects conflicting supervised permissions before collection', async function (scope) {
        const policy = await orchestrator.freezePolicy({
            moduleBoundary: null,
            command: command(),
            source: { kind: 'memory' }
        });
        const supervised = createSupervisedRunCommand(
            policyBaselineCommand(policy),
            {
                ...policy.profile,
                reporters: null,
                baselines: { adapters: [], directory: 'test-baselines', snapshots: false, stale: 'fail' }
            },
            policy.files,
            { projectRoot: process.cwd(), source: { kind: 'frozen-policy', policy }, normalization: null }
        );
        const wire = JSON.stringify(supervised);
        const transported: unknown = JSON.parse(wire);
        scope.assert.equal(supervised.seed, '0');
        scope.assert.deepEqual(frozenSupervisedCommandSchema.parse(transported), transported);
        scope.assert.throws(function rejectWeakenedPermissions() {
            frozenSupervisedCommandSchema.parse({ ...supervised, capabilityRestrictions: { mode: 'disabled' } });
        }, { message: 'Supervised command conflicts with frozen policy.' });
        scope.assert.throws(function rejectWeakenedResources() {
            frozenSupervisedCommandSchema.parse({
                ...supervised,
                processUsageSamplingIntervalMilliseconds: 999
            });
        }, { message: 'Supervised command conflicts with frozen policy.' });
        return scope.assert.collect();
    }),
    test('invocation selection cannot enlarge frozen eligibility', async function (scope) {
        const input = command();
        const config = normalizeConfig({
            profiles: {
                unit: {
                    testFamily: 'microtest',
                    files: { include: [ 'source/integration-tests/runtime/fixtures/selection.test.ts' ] },
                    execution: { processModel: 'in-process' }
                }
            }
        });
        const policy = await orchestrator.freezePolicy({
            moduleBoundary: null,
            command: {
                ...input,
                config,
                request: {
                    ...input.request,
                    selection: {
                        kind: 'filter',
                        filter: { kind: 'equals', field: 'tag', value: 'Fast' }
                    }
                }
            },
            source: { kind: 'memory' }
        });
        const resolved = await orchestrator.resolve({
            kind: 'frozen-policy',
            policy,
            reporting: config,
            invocation: { seed: { value: 7n }, selection: { kind: 'all' } }
        });
        scope.assert.deepEqual(
            resolved.facts.cases.map(function eligibleTitle(testCase) {
                return testCase.id.title;
            }),
            [ 'charges card' ]
        );
        scope.assert.equal(resolved.request.seed.value, 7n);
        await scope.assert.rejects(async function rejectDisjointInvocation() {
            await orchestrator.resolve({
                kind: 'frozen-policy',
                policy,
                reporting: config,
                invocation: {
                    seed: { value: 7n },
                    selection: { kind: 'filter', filter: { kind: 'equals', field: 'tag', value: 'Slow' } }
                }
            });
        }, { message: 'Run selection matched no test cases.' });
        return scope.assert.collect();
    }),
    test('rejects non-microtest policy and engine instances before discovery', async function (scope) {
        const config = normalizeConfig({
            profiles: { unit: { testFamily: 'integration', files: { include: [ file ] } } }
        });
        await scope.assert.rejects(async function freezeIntegration() {
            await orchestrator.freezePolicy({
                moduleBoundary: null,
                command: { ...command(), config },
                source: { kind: 'memory' }
            });
        }, { message: 'Policy freezing requires a Node microtest profile and a portable engine.' });
        await scope.assert.rejects(async function freezeInstance() {
            await orchestrator.freezePolicy({
                moduleBoundary: null,
                command: { ...command(), engine: { kind: 'instance', engine: defaultRunEngine } },
                source: { kind: 'memory' }
            });
        }, { message: 'Policy freezing requires a Node microtest profile and a portable engine.' });
        return scope.assert.collect();
    })
]);
