import { execFile } from 'node:child_process';
import { extname } from 'node:path';
import { suite, test } from '@overkill-dev/test';

function entryPoint(path: string): string {
    return import.meta.resolve(`../../packages/${path}.entry-point${extname(import.meta.url)}`);
}

const runInNode = `
    const { createTestPlanFromTestFiles, runPageTest } = await import(${JSON.stringify(entryPoint('browser/in-page'))});
    const { test } = await import(${JSON.stringify(entryPoint('test/in-page'))});
    const testNode = test('synthetic test', (scope) => scope.assert.collect());
    const plan = createTestPlanFromTestFiles({
        files: [ { file: 'synthetic.test.js', testNode } ],
        root: { annotations: {}, controls: {}, title: 'page' }
    });
    const [ { workId: work } ] = plan.cases;
    await runPageTest({
        attempt: { index: 0 }, plan, seed: 1n, signal: new AbortController().signal, timeoutMilliseconds: null, work
    }).catch((error) => process.stdout.write(error.message));
`;

async function evaluate(script: string): Promise<string> {
    const output = Promise.withResolvers<string>();
    execFile(
        process.execPath,
        [ '--disable-warning=PERM0004', '--input-type=module', '--eval', script ],
        { timeout: 30_000 },
        function finishScript(error, stdout, stderr) {
            if (error === null) {
                output.resolve(stdout);
                return;
            }
            output.reject(new Error(stderr, { cause: error }));
        }
    );
    return await output.promise;
}

export const testNode = suite('In-page edition outside a browser', [
    test('loads in Node and rejects the first test', async function (scope) {
        scope.assert.equal(await evaluate(runInNode), 'Run in-page tests in a browser page.');
        return scope.assert.collect();
    })
]);
