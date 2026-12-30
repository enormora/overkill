import { resolve } from 'node:path';
import { suite, test } from '@overkill-dev/test';

import { schemaIssueMessage } from '../test-support/schema-issue-message.ts';
import { createUnitRunOrchestrator } from '../test-support/create-deterministic-run-orchestrator.ts';

import { createMutationRunCommand } from '../packages/stryker-runner/mutation-execution-policy.ts';
import { normalizeConfig } from '../packages/run/config.entry-point.ts';
import { parseFrozenMicrotestPolicy, type FrozenMicrotestPolicy } from '../packages/run/run.entry-point.ts';
import { policyBaselineCommand } from './frozen-run-policy.ts';
import { createSupervisedCollectCommand } from './run-isolated-command.ts';
import { frozenSupervisedCommandSchema } from './frozen-supervised-command-schema.ts';

const file = 'source/integration-tests/runtime/fixtures/throws-on-import.test.ts';

async function freezePolicy(): Promise<FrozenMicrotestPolicy> {
    const command = createMutationRunCommand({
        cwd: '/project',
        profile: 'unit',
        config: normalizeConfig({ profiles: { unit: { testFamily: 'microtest', files: { include: [ file ] } } } })
    });
    return await createUnitRunOrchestrator().freezePolicy({
        moduleBoundary: null,
        command: { ...command, request: { ...command.request, paths: [ file ] } },
        source: { kind: 'memory' }
    });
}

export const testNode = suite('frozen policy transport', [
    test('transports module boundaries and accepts older unbounded policies', async function (scope) {
        const policy = await freezePolicy();
        const bounded = parseFrozenMicrotestPolicy({
            ...policy,
            moduleBoundary: { projectRoot: policy.projectRoot, sharedRoots: [] }
        });
        const serialized = JSON.stringify(bounded);
        scope.assert.deepEqual(parseFrozenMicrotestPolicy(JSON.parse(serialized)), bounded);
        scope.assert.equal(Object.isFrozen(bounded.moduleBoundary?.sharedRoots), true);
        const { moduleBoundary: _boundary, ...legacy } = policy;
        scope.assert.equal(parseFrozenMicrotestPolicy(legacy).moduleBoundary, null);
        return scope.assert.collect();
    }),
    test('reads older policies without a diagnostic volume as bounded', async function (scope) {
        const policy = await freezePolicy();
        const { diagnosticVolume: _volume, ...request } = policy.request;
        scope.assert.equal(parseFrozenMicrotestPolicy({ ...policy, request }).request.diagnosticVolume, 'bounded');
        return scope.assert.collect();
    }),
    test('rejects inconsistent module roots before importing project code', async function (scope) {
        const policy = await freezePolicy();
        for (
            const [ moduleBoundary, message ] of [
                [ { projectRoot: '.', sharedRoots: [] }, 'Module boundary requires absolute roots.' ],
                [
                    { projectRoot: resolve(policy.projectRoot, 'other'), sharedRoots: [] },
                    'Module boundary conflicts with frozen project root.'
                ],
                [
                    { projectRoot: policy.projectRoot, sharedRoots: [ '.' ] },
                    'Module boundary requires absolute roots.'
                ],
                [
                    { projectRoot: policy.projectRoot, sharedRoots: [ resolve(policy.projectRoot, '..') ] },
                    'Shared module roots must not contain the project root.'
                ]
            ] as const
        ) {
            scope.assert.throws(function rejectInvalidBoundary() {
                parseFrozenMicrotestPolicy({ ...policy, moduleBoundary });
            }, { message });
        }
        return scope.assert.collect();
    }),
    test('validates config identity and absolute roots', async function (scope) {
        const policy = await freezePolicy();
        const configPath = resolve(policy.cwd, 'overkill.config.js');
        const source = {
            kind: 'config-file',
            request: { cwd: policy.cwd, configPath: 'overkill.config.js' },
            resolvedPath: configPath
        } as const;
        scope.assert.deepEqual(parseFrozenMicrotestPolicy({ ...policy, source }).source, source);
        scope.assert.deepEqual(
            parseFrozenMicrotestPolicy({
                ...policy,
                source: { ...source, request: { ...source.request, configPath: null }, resolvedPath: null }
            })
                .source,
            { kind: 'config-file', request: { cwd: policy.cwd, configPath: null }, resolvedPath: null }
        );
        for (
            const [ invalidSource, message ] of [
                [
                    { ...source, request: { ...source.request, cwd: 'relative' } },
                    'Frozen policy requires consistent absolute config roots.'
                ],
                [
                    { ...source, request: { ...source.request, cwd: resolve(policy.cwd, 'other') } },
                    'Frozen policy requires consistent absolute config roots.'
                ],
                [ { ...source, resolvedPath: 'relative' }, 'Frozen policy requires consistent absolute config roots.' ],
                [
                    { ...source, resolvedPath: resolve(policy.cwd, 'other.config.js') },
                    'Frozen config identity conflicts with its load request.'
                ]
            ] as const
        ) {
            scope.assert.throws(function rejectConfigIdentity() {
                parseFrozenMicrotestPolicy({ ...policy, source: invalidSource });
            }, { message });
        }
        return scope.assert.collect();
    }),
    test('requires named file ownership when discovery uses sets', async function (scope) {
        const policy = await freezePolicy();
        const [ descriptor ] = policy.files;
        const profile = { ...policy.profile, files: { sets: { unit: { include: [ file ], exclude: [] } } } };
        const named = parseFrozenMicrotestPolicy({
            ...policy,
            profile,
            files: [ { ...descriptor, fileSet: 'unit' } ]
        });
        scope.assert.equal(named.files[0].fileSet, 'unit');
        scope.assert.throws(function rejectUnownedFile() {
            parseFrozenMicrotestPolicy({ ...policy, profile });
        }, {
            message:
                'Invalid frozen file-set ownership: source/integration-tests/runtime/fixtures/throws-on-import.test.ts'
        });
        scope.assert.throws(function rejectUnknownSet() {
            parseFrozenMicrotestPolicy({ ...policy, profile, files: [ { ...descriptor, fileSet: 'other' } ] });
        }, {
            message:
                'Invalid frozen file-set ownership: source/integration-tests/runtime/fixtures/throws-on-import.test.ts'
        });
        scope.assert.equal(
            parseFrozenMicrotestPolicy({ ...policy, profile: { ...policy.profile, files: null } })
                .files[0]
                .fileSet,
            null
        );
        return scope.assert.collect();
    }),
    test('validates collection transport against frozen discovery', async function (scope) {
        const policy = await freezePolicy();
        const command = createSupervisedCollectCommand(
            policyBaselineCommand(policy),
            {
                ...policy.profile,
                reporters: null,
                baselines: { adapters: [], directory: 'test-baselines', snapshots: false, stale: 'fail' }
            },
            policy.files,
            { projectRoot: '/project', source: { kind: 'frozen-policy', policy }, normalization: null }
        );
        const wire = JSON.stringify(command);
        const transported: unknown = JSON.parse(wire);
        scope.assert.deepEqual(frozenSupervisedCommandSchema.parse(transported), transported);
        scope.assert.throws(function rejectConflictingFiles() {
            frozenSupervisedCommandSchema.parse({ ...command, files: [] });
        }, {
            message: schemaIssueMessage([ {
                code: 'unrecognized_keys',
                keys: [ 'files' ],
                path: [],
                message: 'Unrecognized key: "files"'
            } ])
        });
        return scope.assert.collect();
    })
]);
