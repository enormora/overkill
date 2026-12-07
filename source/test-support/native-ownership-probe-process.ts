import { execFile } from 'node:child_process';
import { resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { integrationFixturePath, integrationSdkEntryPoint } from './integration-sdk-build.ts';

type NativeOwnershipProbe = {
    readonly modulePath: string;
    readonly exportName: string;
    readonly title: string;
    readonly passed: number;
};

export async function runNativeOwnershipProbe(probe: NativeOwnershipProbe): Promise<string> {
    const engineUrl = integrationSdkEntryPoint('engine/engine.entry-point');
    const probeUrl = pathToFileURL(resolvePath(integrationFixturePath(probe.modulePath)));
    const script = `
        import assert from 'node:assert/strict';
        const { createRoot, createTestPlan, execute } = await import(${JSON.stringify(engineUrl.href)});
        const probe = (await import(${JSON.stringify(probeUrl.href)}))[${JSON.stringify(probe.exportName)}];
        const plan = createTestPlan(createRoot({
            title: ${JSON.stringify(probe.title)}, annotations: {}, controls: {}, children: [probe.createSuite()]
        }));
        const result = await execute(plan);
        assert.equal(result.summary.passed, ${JSON.stringify(probe.passed)});
        assert.equal(result.summary.failed, 0);
        assert.deepEqual(result.runnerErrors, []);
    `;
    return await new Promise<string>(function runProbe(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', '--input-type=module', '--eval', script ],
            { timeout: 30_000 },
            function completeProbe(error, stdout, stderr) {
                if (error === null) {
                    resolve(stdout);
                } else {
                    reject(
                        new Error(`${probe.title} failed (${String(error.signal ?? error.code)}): ${stderr}`, {
                            cause: error
                        })
                    );
                }
            }
        );
    });
}
