import { execFile } from 'node:child_process';
import { suite, table } from '@overkill-dev/test';
import { z } from 'zod/v4';

const probe = 'source/integration-tests/runtime/fixtures/authoring-location-probe.test.ts';
const locationsSchema = z.array(z.object({ kind: z.string() }));

async function authoredLocations(entry: string, signal: Readonly<AbortSignal>): Promise<unknown> {
    const output = Promise.withResolvers<string>();
    execFile(process.execPath, [ probe, entry ], { signal }, function finishProbe(error, stdout) {
        if (error === null) {
            output.resolve(stdout);
        } else {
            output.reject(error);
        }
    });
    return JSON.parse(await output.promise);
}

export const testNode = suite('Authoring in a process without a runner', [
    table({
        title: 'records where a test is defined',
        cases: [ 'test', 'compatibility' ],
        caseTitle(entry) {
            return entry;
        },
        async test(scope) {
            const [ location ] = locationsSchema.parse(await authoredLocations(scope.parameters, scope.signal));
            scope.assert.equal(location?.kind, 'known');
            return scope.assert.collect();
        }
    })
]);
