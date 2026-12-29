import { table, suite, test } from '@overkill-dev/test';

import { isDefinedFamilyProfile } from '../../config/types.ts';

import type { NormalizedConfig } from '../../packages/run/run.entry-point.ts';
import { defaultRunRequest, isolatedRunStateDirectory } from '../../test-support/run-command-factory.ts';
import {
    importedFamilyRunner as orchestrator,
    loadFamilyFixture,
    normalizeImportedFamilyConfig as normalizeConfig,
    resolveFamilyFixturePath
} from './support/imported-family-fixture.ts';

const [ analysisFamily, family, stalledFamily ] = await Promise.all([
    loadFamilyFixture('imported-analysis-family'),
    loadFamilyFixture('imported-runtime-family'),
    loadFamilyFixture('stalled-family')
]);
const files = { include: [ resolveFamilyFixturePath('passing.test') ] } as const;
const timeouts = { collectionMilliseconds: 60_000, softMilliseconds: 60_000, hardMilliseconds: 60_000 };

function hostedRuntimeConfig(): NormalizedConfig {
    const config = normalizeConfig({
        runtimeStateDir: isolatedRunStateDirectory(),
        profiles: {
            custom: {
                testFamily: family,
                settings: null,
                files,
                timeouts,
                execution: { processModel: 'worker-pool', maxWorkers: 1, scheduling: 'serial' }
            }
        }
    });
    const profile = config.profiles.custom;
    if (profile === undefined || !isDefinedFamilyProfile(profile) || profile.execution.processModel !== 'worker-pool') {
        throw new Error('Missing worker-pool profile.');
    }
    return {
        ...config,
        profiles: {
            custom: {
                ...profile,
                execution: { ...profile.execution, hostProcess: { kind: 'child', nodeArguments: [] } }
            }
        }
    };
}

export const testNode = suite('imported family transport', [
    test('executes imported runtime variants through a child worker host', async function (scope) {
        const result = await orchestrator.run({
            cwd: process.cwd(),
            engine: { kind: 'default' },
            config: hostedRuntimeConfig(),
            request: defaultRunRequest({ profile: 'custom' })
        });
        scope.assert.equal(result.status, 'passed');
        scope.assert.equal(result.summary.passed, 2);
        scope.assert.deepEqual(result.runnerErrors, []);
        return scope.assert.collect();
    }),
    test('terminates preparation blocked before case admission', async function (scope) {
        const config = normalizeConfig({
            runtimeStateDir: isolatedRunStateDirectory(),
            profiles: {
                custom: {
                    testFamily: stalledFamily,
                    settings: null,
                    files,
                    execution: { processModel: 'supervised-process', scheduling: 'serial' },
                    timeouts: { collectionMilliseconds: 10_000, softMilliseconds: 100, hardMilliseconds: 200 }
                }
            }
        });
        const result = await orchestrator.run({
            cwd: process.cwd(),
            engine: { kind: 'default' },
            config,
            request: defaultRunRequest({ profile: 'custom' })
        });
        scope.assert.equal(result.status, 'failed');
        scope.assert.equal(
            result.runnerErrors.some(function collectionTimeout(error) {
                return error.message === 'Supervised child exceeded collection timeout.';
            }),
            true
        );
        return scope.assert.collect();
    }),
    table({
        title: 'executes imported analysis without invoking bodies',
        cases: [ 'supervised-process', 'worker-pool' ] as const,
        caseTitle(processModel) {
            return processModel;
        },
        async test(scope) {
            const processModel = scope.parameters;

            const execution = processModel === 'worker-pool'
                ? { processModel, maxWorkers: 1, scheduling: 'serial' as const }
                : { processModel, scheduling: 'serial' as const };
            const config = normalizeConfig({
                runtimeStateDir: isolatedRunStateDirectory(),
                profiles: {
                    custom: {
                        testFamily: analysisFamily,
                        settings: null,
                        files: { include: [ resolveFamilyFixturePath('analysis-body.test') ] },
                        execution,
                        timeouts
                    }
                }
            });
            const result = await orchestrator.run({
                cwd: process.cwd(),
                engine: { kind: 'default' },
                config,
                request: defaultRunRequest({ profile: 'custom' })
            });
            scope.assert.equal(result.status, 'passed');
            scope.assert.equal(result.summary.passed, 1);
            scope.assert.deepEqual(result.runnerErrors, []);
            return scope.assert.collect();
        }
    }),
    table({
        title: 'executes imported runtime variants across process models',
        cases: [ 'supervised-process', 'worker-pool' ] as const,
        caseTitle(processModel) {
            return processModel;
        },
        async test(scope) {
            const processModel = scope.parameters;

            const execution = processModel === 'worker-pool'
                ? {
                    processModel,
                    maxWorkers: 1,
                    scheduling: 'serial' as const,
                    workDistribution: { mode: 'case' as const }
                }
                : { processModel, scheduling: 'serial' as const };
            const config = normalizeConfig({
                runtimeStateDir: isolatedRunStateDirectory(),
                profiles: {
                    custom: {
                        testFamily: family,
                        settings: null,
                        files,
                        execution,
                        timeouts
                    }
                }
            });
            const result = await orchestrator.run({
                cwd: process.cwd(),
                engine: { kind: 'default' },
                config,
                request: defaultRunRequest({ profile: 'custom' })
            });
            scope.assert.equal(result.status, 'passed');
            scope.assert.equal(result.summary.passed, 2);
            scope.assert.deepEqual(
                result
                    .perTest
                    .map(function variant(item) {
                        return item.workId.familyVariant?.key;
                    })
                    .toSorted(function variantOrder(left = '', right = '') {
                        return left.localeCompare(right);
                    }),
                [ 'first', 'second' ]
            );
            scope.assert.deepEqual(result.runnerErrors, []);
            return scope.assert.collect();
        }
    })
]);
