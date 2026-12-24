import { suite, table, test } from '@overkill-dev/test';
import {
    createRunEvidenceMemory,
    currentRunEvidenceMemory,
    withDiagnosticVolumeMemory
} from './run-evidence-memory.ts';

export const testNode = suite('Run evidence memory', [
    table({
        title: 'charges the JSON-encoded size',
        cases: [
            { text: 'plain', encodedBytes: 5 },
            { text: '"\\', encodedBytes: 4 },
            { text: '\n\u{1B}', encodedBytes: 12 },
            { text: 'é', encodedBytes: 2 }
        ],
        caseTitle({ text }) {
            return JSON.stringify(text);
        },
        test(scope) {
            const { encodedBytes, text } = scope.parameters;
            const evidence = Buffer.from(text);
            scope.assert.deepEqual(createRunEvidenceMemory(64).retain(evidence, 0), {
                byteLength: evidence.byteLength,
                encodedBytes
            });
            return scope.assert.collect();
        }
    }),
    test('keeps the leading bytes that still fit', function (scope) {
        const memory = createRunEvidenceMemory(10);
        memory.retain(Buffer.from('first'), 2);
        scope.assert.deepEqual(memory.retain(Buffer.from('second'), 1), { byteLength: 2, encodedBytes: 3 });
        return scope.assert.collect();
    }),
    test('retains nothing when the envelope alone exceeds the limit', function (scope) {
        scope.assert.equal(createRunEvidenceMemory(4).retain(Buffer.from('text'), 8).byteLength, 0);
        return scope.assert.collect();
    }),
    test('reuses released memory', function (scope) {
        const memory = createRunEvidenceMemory(4);
        memory.release(memory.retain(Buffer.from('four'), 0).encodedBytes);
        scope.assert.equal(memory.retain(Buffer.from('next'), 0).byteLength, 4);
        return scope.assert.collect();
    }),
    test('unbounded runs stop at the run-wide ceiling', async function (scope) {
        const retained = await withDiagnosticVolumeMemory('unbounded', async function retainPastCeiling() {
            const memory = currentRunEvidenceMemory();
            memory.retain(new Uint8Array(), 268_435_454);
            return memory.retain(Buffer.from('tail'), 0).byteLength;
        });
        scope.assert.equal(retained, 2);
        return scope.assert.collect();
    }),
    test('bounded runs rely on the profile limits alone', async function (scope) {
        const retained = await withDiagnosticVolumeMemory('bounded', async function retainPastCeiling() {
            const memory = currentRunEvidenceMemory();
            memory.retain(new Uint8Array(), 268_435_456);
            return memory.retain(Buffer.from('tail'), 0).byteLength;
        });
        scope.assert.equal(retained, 4);
        return scope.assert.collect();
    })
]);
