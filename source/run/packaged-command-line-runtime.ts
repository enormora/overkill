import type { CommandLineRunner } from './command-line-runner.ts';
import { activatePackagedRuntime, canActivatePackagedRuntime } from './packaged-runtime-bytecode.ts';

const runtimeLocation = {
    archive: new URL('./command-line-runtime-assets.txt', import.meta.url),
    root: new URL('./command-line-runtime-assets/', import.meta.url),
    name: 'command-line'
};

type CommandLineRuntime = { readonly createCliRunner: () => Promise<CommandLineRunner>; };

function isCommandLineRuntime(value: unknown): value is CommandLineRuntime {
    return typeof value === 'object' && value !== null && typeof Reflect.get(value, 'createCliRunner') === 'function';
}

async function openPackagedCommandLineRunner(
    cwd: string,
    lifetime: DisposableStack
): Promise<CommandLineRunner | null> {
    using setup = new DisposableStack();
    const runtime = await activatePackagedRuntime(cwd, runtimeLocation, setup);
    if (runtime === null || !isCommandLineRuntime(runtime.exports)) {
        return null;
    }
    const runner = await runtime.exports.createCliRunner();
    lifetime.use(setup.move());
    return runner;
}

export async function loadPackagedCommandLineRunner(
    cwd: string,
    lifetime: DisposableStack
): Promise<CommandLineRunner | null> {
    if (!canActivatePackagedRuntime()) {
        return null;
    }
    try {
        return await openPackagedCommandLineRunner(cwd, lifetime);
    } catch {
        return null;
    }
}
