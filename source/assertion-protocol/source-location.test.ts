import { suite, test } from '@overkill-dev/test';
import { defineCompositeAssertion } from '@overkill-dev/test/assert';

import { installNodePlatform } from '../platform/install-node-platform.ts';
import {
    captureSourceLocation,
    resolveSourceLocation,
    sourceLocationFromStack,
    unknownSourceLocation
} from './source-location.ts';
import { forwardAssertionSourceLocations, sourceLocationsWithCurrentForwarding } from './source-location-forwarding.ts';
import type { SourceLocation } from './assertion-node-shape.ts';

installNodePlatform();

const capturedSourceLocation = defineCompositeAssertion({
    name: 'captured source location',
    assert(check, location: SourceLocation) {
        if (location.kind !== 'known') {
            return check.equal(location.kind, 'known');
        }
        return check.group([
            check.match(location.file, /source-location\.test\.ts$/u),
            check.number(location.line),
            check.number(location.column)
        ]);
    }
});

export const testNode = suite('Assertion source locations', [
    test('sourceLocationFromStack() parses file URL stack frames', function (scope) {
        const archive = 'file:///workspace/node_modules/@overkill-dev/run/run/supervisor-runtime-assets';
        scope.assert.deepEqual(
            sourceLocationFromStack(
                [
                    'Error',
                    '    at captureSourceLocation (file:///workspace/source/assertion-protocol/source-location.ts:42:19)',
                    `    at captureTestDefinition (${archive}/supervisor.cjs:12:7)`,
                    `    at authorCase (${archive}/316.cjs:8:12)`,
                    '    at body (file:///workspace/source/users.test.ts:10:5)'
                ]
                    .join('\n')
            ),
            {
                column: 5,
                file: '/workspace/source/users.test.ts',
                kind: 'known',
                line: 10
            }
        );

        return scope.assert.collect();
    }),
    test('sourceLocationFromStack() parses plain path stack frames', function (scope) {
        scope.assert.deepEqual(
            sourceLocationFromStack(
                [
                    'Error',
                    '    at captureSourceLocation (/workspace/source/assertion-protocol/source-location.ts:42:19)',
                    '    at body (/workspace/source/users.test.ts:12:7)'
                ]
                    .join('\n')
            ),
            {
                column: 7,
                file: '/workspace/source/users.test.ts',
                kind: 'known',
                line: 12
            }
        );

        return scope.assert.collect();
    }),
    test('sourceLocationFromStack() returns the unknown location for unusable stacks', function (scope) {
        scope.assert.deepEqual(
            sourceLocationFromStack(
                [
                    'Error',
                    '    at captureSourceLocation (file:///workspace/source/assertion-protocol/source-location.ts:42:19)',
                    '    at node:internal/test_runner/test:1:1'
                ]
                    .join('\n')
            ),
            unknownSourceLocation
        );

        return scope.assert.collect();
    }),
    test('sourceLocationFromStack() preserves invalid file URL stack frames', function (scope) {
        scope.assert.deepEqual(
            sourceLocationFromStack('Error\n    at body (file:///%zz/source/users.test.ts:13:8)'),
            {
                column: 8,
                file: 'file:///%zz/source/users.test.ts',
                kind: 'known',
                line: 13
            }
        );

        return scope.assert.collect();
    }),
    test(
        'captureSourceLocation() returns a memoized provider for the capture callsite',
        function (scope) {
            const location = captureSourceLocation();
            const first = location();
            const second = location();

            scope.assert.equal(first, second);
            scope.assert(capturedSourceLocation, first);

            return scope.assert.collect();
        }
    ),
    test('resolveSourceLocation() protects failures from provider errors', function (scope) {
        scope.assert.deepEqual(
            resolveSourceLocation(function throwLocationError() {
                throw new Error('location failed');
            }),
            unknownSourceLocation
        );

        return scope.assert.collect();
    }),
    test('resolveSourceLocation() rejects invalid known provider results', function (scope) {
        scope.assert.throws(function resolveInvalidLocation() {
            resolveSourceLocation(function invalidKnownLocation() {
                return { column: null, file: '', kind: 'known' as const, line: null };
            });
        }, { message: 'Known source location file must not be empty.' });

        return scope.assert.collect();
    }),
    test('assertion source location forwarding preserves nested authoring chains', function (scope) {
        const outerLocation = { column: 1, file: 'macro.ts', kind: 'known' as const, line: 2 };
        const innerLocation = { column: 3, file: 'body.ts', kind: 'known' as const, line: 4 };
        const assertionLocation = { column: 5, file: 'assertion.ts', kind: 'known' as const, line: 6 };

        const sourceLocations = forwardAssertionSourceLocations([ outerLocation ], function forwardOuter() {
            return forwardAssertionSourceLocations([ innerLocation ], function forwardInner() {
                return sourceLocationsWithCurrentForwarding(function captureAssertion() {
                    return assertionLocation;
                });
            });
        });

        scope.assert.deepEqual(sourceLocations, [ outerLocation, innerLocation, assertionLocation ]);
        scope.assert.throws(function forwardWithoutLocations() {
            forwardAssertionSourceLocations([] as never, function noop() {
                return null;
            });
        }, { message: 'Assertion source location forwarding requires at least one location.' });

        return scope.assert.collect();
    })
]);
