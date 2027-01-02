import { execFile } from 'node:child_process';
import { suite, test } from '@overkill-dev/test';
import { readProcessEnvironment } from '../../../run/node-host-readers.ts';

const childrenUsageUrl = new URL('../../../bench/children-usage.ts', import.meta.url);
const reportAccess = `
    const { openChildrenUsage } = await import(${JSON.stringify(childrenUsageUrl.href)});
    process.stdout.write(JSON.stringify(await openChildrenUsage()));
`;

async function evaluateWithoutNativeAccess(script: string): Promise<unknown> {
    const output = Promise.withResolvers<unknown>();
    execFile(
        process.execPath,
        [ '--permission', '--allow-fs-read=*', '--input-type=module', '--eval', script ],
        { env: { ...readProcessEnvironment(process), NODE_OPTIONS: '' }, timeout: 30_000 },
        function finishScript(error, stdout, stderr) {
            if (error === null) {
                output.resolve(JSON.parse(stdout));
                return;
            }
            output.reject(new Error(stderr, { cause: error }));
        }
    );
    return await output.promise;
}

export const testNode = suite('access to the usage of finished children', [
    test('explains that the permission model denies it', async function (scope) {
        scope.assert.deepEqual(await evaluateWithoutNativeAccess(reportAccess), {
            availability: 'unavailable',
            reason: 'The operating system usage is not accessible: ' +
                'Access to this API has been restricted. Use --allow-ffi to manage permissions.'
        });
        return scope.assert.collect();
    })
]);
