import { execFile } from 'node:child_process';
import { consumerEnvironment } from './consumer-environment.ts';

export async function evaluateInConsumer(consumerDirectory: string, script: string): Promise<string> {
    return await new Promise(function executeConsumer(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', '--input-type=module', '--eval', script ],
            { timeout: 120_000, env: consumerEnvironment(consumerDirectory), cwd: consumerDirectory },
            function completed(error, stdout, stderr) {
                if (error === null) {
                    resolve(stdout);
                } else {
                    reject(new Error(`Package consumer failed: ${stderr}`, { cause: error }));
                }
            }
        );
    });
}
