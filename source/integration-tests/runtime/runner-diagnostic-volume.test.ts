import { suite, table, test } from '@overkill-dev/test';

import { defaultFailureArtifactPolicy } from '../../engine/failure-artifact-policy.ts';
import {
    boundedTestView,
    diagnosticVolumeProject,
    printedBytes,
    responseBodyBytes,
    runForDiagnostics,
    writeHttpCase,
    writePrintingCase
} from '../../test-support/diagnostic-volume-project.ts';

const run = [ 'run', '--profile', 'cases', '--record' ] as const;
const unboundedRun = [ ...run, '--unbounded-diagnostics' ] as const;
const megabyte = 1_048_576;

export const testNode = suite('runner diagnostic volume', [
    table({
        title: 'keeps output beyond the profile limit only for an unbounded run',
        cases: [ 'supervised-process', 'worker-pool' ] as const,
        caseTitle(processModel) {
            return processModel;
        },
        async test(scope) {
            const project = await diagnosticVolumeProject(scope.cleanup, scope.parameters, {});
            await writePrintingCase(project);
            const bounded = await runForDiagnostics(project, run);
            const unbounded = await runForDiagnostics(project, unboundedRun);
            scope.assert.partialDeepEqual(bounded, {
                recorded: 'bounded',
                verdicts: [ 'fail' ],
                printedBytes: defaultFailureArtifactPolicy.capturedOutputBytes,
                outputTruncated: true
            });
            scope.assert.partialDeepEqual(unbounded, {
                recorded: 'unbounded',
                verdicts: [ 'fail' ],
                printedBytes,
                outputTruncated: false
            });
            scope.assert.true(unbounded.terminalBytes < printedBytes / 2);
            return scope.assert.collect();
        }
    }),
    test('exceeds the per-run storage budget only for an unbounded run', async function (scope) {
        const project = await diagnosticVolumeProject(scope.cleanup, 'supervised-process', {
            maxRunBytes: megabyte / 2
        });
        await writePrintingCase(project);
        const bounded = await runForDiagnostics(project, run);
        const unbounded = await runForDiagnostics(project, unboundedRun);
        scope.assert.partialDeepEqual(bounded, { verdicts: [ 'fail' ], printedBytes: 0 });
        scope.assert.partialDeepEqual(unbounded, { verdicts: [ 'fail' ], printedBytes });
        return scope.assert.collect();
    }),
    test('respects the shared store budget and keeps the verdict of an unbounded run', async function (scope) {
        const project = await diagnosticVolumeProject(scope.cleanup, 'supervised-process', {
            maxStoreBytes: megabyte
        });
        await writePrintingCase(project);
        scope.assert.partialDeepEqual(await runForDiagnostics(project, unboundedRun), {
            recorded: 'unbounded',
            verdicts: [ 'fail' ],
            printedBytes: 0,
            outputTruncated: true
        });
        return scope.assert.collect();
    }),
    test('expands saved HTTP bodies without changing what the test sees', async function (scope) {
        const project = await diagnosticVolumeProject(scope.cleanup, 'supervised-process', {});
        await writeHttpCase(project);
        const body = Buffer.from('y'.repeat(responseBodyBytes)).toString('base64');
        const bounded = await runForDiagnostics(project, run);
        const unbounded = await runForDiagnostics(project, unboundedRun);
        const view = boundedTestView.length;
        scope.assert.deepEqual([ bounded.printedBytes, unbounded.printedBytes ], [ view, view ]);
        scope.assert.false(bounded.httpTranscript.includes(body));
        scope.assert.true(unbounded.httpTranscript.includes(body));
        return scope.assert.collect();
    }),
    test('replay inherits the recorded diagnostic volume', async function (scope) {
        const project = await diagnosticVolumeProject(scope.cleanup, 'supervised-process', {});
        await writePrintingCase(project);
        const original = await runForDiagnostics(project, unboundedRun);
        const replayed = await runForDiagnostics(project, [ 'replay', original.id ]);
        scope.assert.notEqual(replayed.id, original.id);
        scope.assert.partialDeepEqual(replayed, { requested: 'unbounded', recorded: 'unbounded', printedBytes });
        return scope.assert.collect();
    })
]);
