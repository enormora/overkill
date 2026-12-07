import { execFile } from 'node:child_process';
import { resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readProcessEnvironment } from '../../../run/node-host-readers.ts';

type FixtureEnvironment = ReturnType<typeof readProcessEnvironment>;

function mutationFixtureEnvironment(): FixtureEnvironment {
    const env = readProcessEnvironment(process);
    if (env.NODE_COMPILE_CACHE !== undefined || env.NODE_V8_COVERAGE !== undefined) {
        return env;
    }
    return { ...env, NODE_COMPILE_CACHE: resolvePath('target/stryker-fixture-compile-cache') };
}

async function executeNode(
    args: readonly string[],
    cwd: string,
    environment: FixtureEnvironment | null
): Promise<string> {
    return await new Promise<string>(function receiveScriptOutput(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', ...args ],
            { cwd, env: environment ?? undefined, timeout: 120_000 },
            function completeScript(error, stdout, stderr) {
                if (error === null) {
                    resolve(stdout);
                } else {
                    reject(new Error([ stdout, stderr ].join('\n'), { cause: error }));
                }
            }
        );
    });
}

export async function executeNodeScript(
    script: string,
    scriptArguments: readonly string[],
    cwd: string
): Promise<string> {
    return await executeNode([ '--input-type=module', '--eval', script, ...scriptArguments ], cwd, null);
}

export async function executeMutationScript(
    script: string,
    scriptArguments: readonly string[],
    cwd: string
): Promise<string> {
    return await executeNode(
        [ '--input-type=module', '--eval', script, ...scriptArguments ],
        cwd,
        mutationFixtureEnvironment()
    );
}

export async function executeMutationModule(module: URL, args: readonly string[], cwd: string): Promise<string> {
    return await executeNode([ fileURLToPath(module), ...args ], cwd, mutationFixtureEnvironment());
}
