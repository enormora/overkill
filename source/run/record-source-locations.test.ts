import { suite, test } from '@overkill-dev/test';
import { recordSourceLocations } from './record-source-locations.ts';

export const testNode = suite('recorded source locations', [
    test('retains witness coordinates relative to the project root', function (scope) {
        const record = {
            replayWitness: {
                target: {
                    location: {
                        kind: 'known',
                        file: '/project/source/example.ts',
                        line: 12,
                        column: 8
                    }
                }
            }
        };
        scope.assert.deepEqual(recordSourceLocations(record, '/project'), {
            replayWitness: { target: { location: { kind: 'known', file: 'source/example.ts', line: 12, column: 8 } } }
        });
        return scope.assert.collect();
    }),
    test('marks coordinates outside the project unknown', function (scope) {
        const external = { kind: 'known', file: '/other/source.ts', line: 2, column: 1 };
        const record = { result: { perTest: [ { definitionLocations: [ external ] } ] } };
        scope.assert.deepEqual(recordSourceLocations(record, '/project'), {
            result: { perTest: [ { definitionLocations: [ { kind: 'unknown' } ] } ] }
        });
        return scope.assert.collect();
    }),
    test('reuses evidence that needs no source path changes', function (scope) {
        const location = { kind: 'known', file: 'source/example.ts', line: 12, column: 8 };
        const record = { result: { perTest: [ { definitionLocations: [ location ] } ] } };
        scope.assert.equal(recordSourceLocations(record, '/project'), record);
        return scope.assert.collect();
    }),
    test('preserves unknown locations and opaque diagnostic data', function (scope) {
        const location = { kind: 'unknown' };
        const opaque = { location: { kind: 'known', file: '/outside/file.txt', line: 2, column: 1 } };
        const record = { result: { sourceLocations: [ location ], value: opaque } };
        scope.assert.deepEqual(recordSourceLocations(record, '/project'), record);
        return scope.assert.collect();
    })
]);
