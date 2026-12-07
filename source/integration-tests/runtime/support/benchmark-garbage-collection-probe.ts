import { execFile } from 'node:child_process';
import { integrationFixturePath } from '../../../test-support/integration-sdk-build.ts';

export async function runExposedGarbageCollectionProbe(): Promise<string> {
    const fixture = integrationFixturePath(
        'source/integration-tests/runtime/fixtures/direct-garbage-collection.test.ts'
    );
    return new Promise(function captureProbeOutput(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', '--expose-gc', fixture ],
            { encoding: 'utf8' },
            function completed(error: Error | null, stdout: string) {
                if (error !== null) {
                    reject(error);
                    return;
                }
                resolve(stdout);
            }
        );
    });
}
