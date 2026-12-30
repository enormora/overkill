import { suite, test } from '@overkill-dev/test';

import { ConfigError } from '../run/config.entry-point.ts';
import { parseRunnerOptions } from './runner-settings-schema.ts';

export const testNode = suite('Stryker worker settings', [
    test('preserves explicit bigint precision and enabled freshness', function (scope) {
        scope.assert.deepEqual(parseRunnerOptions({ seed: '900719925474099312345', freshState: true }), {
            configPath: null,
            paths: [],
            profile: null,
            seed: '900719925474099312345',
            freshState: true,
            artifactPersistence: 'off'
        });
        return scope.assert.collect();
    }),
    test('normalizes remaining settings without replacing the coordinator seed', function (scope) {
        for (const value of [ { seed: '42' }, { seed: '42', profile: null, configPath: null } ]) {
            scope.assert.deepEqual(parseRunnerOptions(value), {
                configPath: null,
                paths: [],
                profile: null,
                freshState: false,
                artifactPersistence: 'off',
                seed: '42'
            });
        }
        scope.assert.equal(parseRunnerOptions({ seed: '42', profile: ' unit-fast ' }).profile, ' unit-fast ');
        scope.assert.deepEqual(parseRunnerOptions({ seed: '42', paths: [ 'unit.test.ts' ] }).paths, [ 'unit.test.ts' ]);
        scope.assert.equal(parseRunnerOptions({ seed: '42', configPath: 'policy.ts' }).configPath, 'policy.ts');
        return scope.assert.collect();
    }),
    test('normalizes diagnostic persistence without enabling other settings', function (scope) {
        for (const artifactPersistence of [ 'off', 'failures', 'all' ]) {
            const settings = parseRunnerOptions({ seed: '42', artifactPersistence });
            scope.assert.equal(settings.artifactPersistence, artifactPersistence);
            scope.assert.equal(settings.freshState, false);
        }
        for (const artifactPersistence of [ true, null, 'failure', 'ALL', [] ]) {
            scope.assert.throws(function invalidPersistence() {
                parseRunnerOptions({ seed: '42', artifactPersistence });
            }, { type: ConfigError });
        }
        return scope.assert.collect();
    }),
    test('rejects malformed settings and missing worker seeds', function (scope) {
        const blankPattern = String.raw`/\S/u`;
        const malformedSeed = String.raw`at seed: string doesn’t match expected pattern /^(?:0|[1-9]\d*)$/u`;
        const invalid = [
            { value: null, issue: 'expected object, but got null' },
            { value: [], issue: 'expected object, but got array' },
            { value: 'unit', issue: 'expected object, but got string' },
            { value: {}, issue: 'at seed: missing property; expected string' },
            { value: undefined, issue: 'expected object, but got undefined' },
            { value: { seed: null }, issue: 'at seed: expected string, but got null' },
            { value: { seed: 42 }, issue: 'at seed: expected string, but got number' },
            { value: { seed: '-1' }, issue: malformedSeed },
            { value: { seed: '1.2' }, issue: malformedSeed },
            { value: { seed: ' 42' }, issue: malformedSeed },
            { value: { seed: '01' }, issue: malformedSeed },
            { value: { seed: '42', freshState: null }, issue: 'at freshState: expected boolean, but got null' },
            { value: { seed: '42', freshState: 'true' }, issue: 'at freshState: expected boolean, but got string' },
            {
                value: { seed: '42', configPath: '' },
                issue: `at configPath: string doesn’t match expected pattern ${blankPattern}`
            },
            {
                value: { seed: '42', configPath: ' ' },
                issue: `at configPath: string doesn’t match expected pattern ${blankPattern}`
            },
            { value: { seed: '42', configPath: 1 }, issue: 'at configPath: expected string, but got number' },
            { value: { seed: '42', paths: '' }, issue: 'at paths: expected array, but got string' },
            {
                value: { seed: '42', paths: [ '' ] },
                issue: `at paths[0]: string doesn’t match expected pattern ${blankPattern}`
            },
            { value: { seed: '42', paths: [ 1 ] }, issue: 'at paths[0]: expected string, but got number' },
            { value: { seed: '42', profile: 1 }, issue: 'at profile: expected string, but got number' },
            {
                value: { seed: '42', profile: [ 'unit', 'integration' ] },
                issue: 'at profile: expected string, but got array'
            },
            { value: { seed: '42', profiles: [ 'unit' ] }, issue: 'unexpected additional property: "profiles"' },
            { value: { seed: '42', browser: true }, issue: 'unexpected additional property: "browser"' }
        ];
        for (const { value, issue } of invalid) {
            scope.assert.throws(function parseInvalidSettings() {
                return parseRunnerOptions(value);
            }, {
                type: ConfigError,
                message: `Invalid overkill Stryker settings: FormattedZodError: Validation failed: ${issue}`
            });
        }
        return scope.assert.collect();
    })
]);
