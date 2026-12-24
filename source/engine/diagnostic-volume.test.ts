import { suite, table } from '@overkill-dev/test';
import { combineDiagnosticVolumes } from './diagnostic-volume.ts';

export const testNode = suite('Diagnostic volume', [
    table({
        title: 'combined runs are unbounded when any run was',
        cases: [
            { volumes: [ 'bounded', 'bounded' ], expected: 'bounded' },
            { volumes: [ 'bounded', 'unbounded' ], expected: 'unbounded' }
        ] as const,
        test(scope) {
            const { expected, volumes } = scope.parameters;
            scope.assert.equal(combineDiagnosticVolumes(volumes), expected);
            return scope.assert.collect();
        }
    })
]);
