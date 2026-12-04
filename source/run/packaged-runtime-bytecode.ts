import { evaluatePackagedRuntime } from './evaluate-runtime-bytecode.ts';
import { readProcessEnvironment } from './node-host-readers.ts';
import { readPackagedRuntimeArchive } from './packaged-worker-archive.ts';
import { installPackagedRuntimeHooks, moduleContexts, resolveCompatibleSdk } from './packaged-worker-runtime.ts';
import { canShareStartupModules } from './worker-compile-cache.ts';

type RuntimeArchive = ReadonlyMap<string, Uint8Array>;
type RuntimeLocation = {
    readonly archive: URL;
    readonly root: URL;
    readonly name: string;
};
type ActivatedRuntime = { readonly archive: RuntimeArchive; readonly exports: unknown; };

export function canActivatePackagedRuntime(): boolean {
    return readProcessEnvironment(process).NODE_V8_COVERAGE === undefined && canShareStartupModules();
}

export async function activatePackagedRuntime(
    cwd: string,
    runtime: RuntimeLocation,
    setup: Pick<DisposableStack, 'defer'>
): Promise<ActivatedRuntime | null> {
    const archive = await readPackagedRuntimeArchive(runtime.archive);
    const sdk = await resolveCompatibleSdk(cwd);
    const contexts = sdk === null ? null : moduleContexts(sdk, archive);
    if (contexts === null) {
        return null;
    }
    const hooks = installPackagedRuntimeHooks(archive, contexts, runtime.root);
    setup.defer(hooks.deregister.bind(hooks));
    return { archive, exports: await evaluatePackagedRuntime(archive, runtime.root, runtime.name) };
}
