import { suite, test } from '@overkill-dev/test';
import { createRetainedCompilerFingerprinter, sourceFingerprint } from './compiler-file-system.ts';

const initialSource = 'a'.repeat(4096);
const changedSource = 'b'.repeat(4096);
const path = '/project/source.ts';

export const testNode = suite('compiler source fingerprints', [
    test('detects changed bytes even when file reads reuse the same buffer', function (scope) {
        const reusable = Buffer.alloc(initialSource.length);
        let contents: string | null = initialSource;
        const fingerprint = createRetainedCompilerFingerprinter(function read() {
            if (contents === null) {
                return undefined;
            }
            reusable.write(contents);
            return reusable;
        }, reusable);
        const initialRead = [ fingerprint(path), fingerprint(path) ];
        contents = changedSource;
        const afterEdit = fingerprint(path);
        contents = null;
        scope.assert.deepEqual<unknown, unknown>(
            [ ...initialRead, afterEdit, fingerprint(path) ],
            [
                sourceFingerprint(initialSource),
                sourceFingerprint(initialSource),
                sourceFingerprint(changedSource),
                null
            ]
        );
        scope.assert.notEqual(afterEdit, initialRead[0]);
        return scope.assert.collect();
    }),
    test('hashes invalid UTF-8 bytes the same way as the decoded compiler input', function (scope) {
        scope.assert.equal(sourceFingerprint(Buffer.from([ 0xFF ])), sourceFingerprint('�'));
        return scope.assert.collect();
    })
]);
