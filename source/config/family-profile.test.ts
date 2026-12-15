import { table, suite, test } from '@overkill-dev/test';

import { runtimeFamily } from '../test-support/runtime-family-fixture.ts';
import { normalizeConfig } from './config.ts';
import { copyConfig } from './snapshot.ts';
import { validateNormalizedConfig } from './validation.ts';

export const testNode = suite('runtime family profiles', [
    table({
        title: 'rejects untyped settings before loading',
        cases: [ {}, { count: 'three' }, { project: './tsconfig.json' } ],
        caseTitle(settings) {
            return JSON.stringify(settings);
        },
        test(scope) {
            const settings = scope.parameters;

            const events: string[] = [];
            const family = runtimeFamily(function (event) {
                events.push(event);
            });
            scope.assert.throws(function () {
                return normalizeConfig({
                    profiles: {
                        custom: {
                            testFamily: family,
                            settings,
                            files: { include: [ 'source/**/*.test.ts' ] },
                            execution: { processModel: 'in-process' }
                        }
                    }
                });
            }, { message: /"path":\s*\[\s*"count"\s*\]/u });
            scope.assert.deepEqual(events, []);
            return scope.assert.collect();
        }
    }),
    test('normalizes and snapshots definitions without loading a backend', function (scope) {
        const events: string[] = [];
        const family = runtimeFamily(function (event) {
            events.push(event);
        });
        const config = normalizeConfig({
            profiles: {
                custom: {
                    testFamily: family,
                    settings: { count: 3 },
                    files: { include: [ 'source/**/*.test.ts' ] },
                    execution: { processModel: 'in-process' }
                }
            }
        });
        validateNormalizedConfig(config);
        const snapshot = copyConfig(config);
        scope.assert.equal(snapshot.profiles.custom?.testFamily, family);
        scope.assert.deepEqual(events, []);
        scope.assert.equal(config.profiles.microtest?.testFamily, 'microtest');
        return scope.assert.collect();
    }),
    test('rejects conflicting implementations before loading', function (scope) {
        const events: string[] = [];
        const files = { include: [ 'source/**/*.test.ts' ] } as const;
        scope.assert.throws(function () {
            return normalizeConfig({
                profiles: {
                    first: {
                        testFamily: runtimeFamily(function (event) {
                            events.push(event);
                        }),
                        settings: { count: 1 },
                        files,
                        execution: { processModel: 'in-process' }
                    },
                    second: {
                        testFamily: runtimeFamily(function (event) {
                            events.push(event);
                        }),
                        settings: { count: 2 },
                        files,
                        execution: { processModel: 'in-process' }
                    }
                }
            });
        }, { message: 'Conflicting family implementations: @example/runtime' });
        scope.assert.deepEqual(events, []);
        return scope.assert.collect();
    })
]);
