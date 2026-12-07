import { suite, test } from '@overkill-dev/test';
import { formatErrorDiagnostics } from './command-line-error-evidence.ts';

const retainedSlots = 100;

export const testNode = suite('CLI aggregate diagnostics', [
    test('caps the number of inspected slots and does not invoke error accessors', function (scope) {
        const primary = new Error('primary');
        const secondary = new Error('secondary');
        const error = new AggregateError([ primary, secondary ], 'aggregate', { cause: primary });
        const entries: unknown[] = [ primary, secondary ];
        Object.defineProperty(entries, 2, {
            get(): never {
                throw new Error('supplemental accessor should not run');
            }
        });
        entries[retainedSlots] = new Error('beyond limit');
        Object.defineProperty(error, 'errors', { value: entries });
        scope.assert.deepEqual(formatErrorDiagnostics('failure', error), [
            'Overkill failure: primary',
            'Overkill internal error: secondary',
            '[serialization omitted: aggregate entries 100]'
        ]);
        return scope.assert.collect();
    })
]);
