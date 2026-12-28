import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod/v4';
import { suite } from '@overkill-dev/test';
import { inPageModules } from '../../browser/in-page-modules.ts';
import { packageConsumer } from './support/package-consumer.ts';

const harnessModule = '@overkill-dev/browser/in-page';
const bundleScript = fileURLToPath(import.meta.resolve('./support/bundle-for-page.js'));
const messagesSchema = z.array(z.string()).readonly();

async function bundleForPage(directory: string, specifier: string): Promise<readonly string[]> {
    const output = Promise.withResolvers<string>();
    execFile(
        process.execPath,
        [ bundleScript, directory, specifier ],
        { timeout: 120_000 },
        function finishBundle(error, stdout) {
            if (error === null) {
                output.resolve(stdout);
                return;
            }
            output.reject(error);
        }
    );
    return messagesSchema.parse(JSON.parse(await output.promise));
}

const { table } = packageConsumer('packaged in-page edition', function consumerFixture(directory) {
    async function bundle(specifier: string): Promise<readonly string[]> {
        return await bundleForPage(directory, specifier);
    }
    return { bundle };
});

export const testNode = suite('Packaged in-page edition', [
    table({
        title: 'bundles for a browser without Node modules',
        cases: [ harnessModule, ...Object.values(inPageModules) ],
        caseTitle(specifier) {
            return specifier;
        },
        async test(scope) {
            scope.assert.deepEqual(await scope.resources.consumer.bundle(scope.parameters), []);
            return scope.assert.collect();
        }
    })
]);
