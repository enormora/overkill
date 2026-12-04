import { createStoredValue } from '../stored-value.ts';
import { activatePackagedRuntime, canActivatePackagedRuntime } from './packaged-runtime-bytecode.ts';
import { installPackagedSdkRoutes } from './packaged-worker-runtime.ts';

type Supervisor = {
    readonly authoring: unknown;
    readonly property: unknown;
    readonly engine: unknown;
    readonly runNodeSupervisedChild: () => Promise<void>;
};

const archiveUrl = new URL('./supervisor-runtime-assets.txt', import.meta.url);
const root = new URL('./supervisor-runtime-assets/', import.meta.url);
const runtimeLocation = { archive: archiveUrl, root, name: 'supervisor' };
const sdkEntries = [
    [ '@overkill-dev/test', 'supervisor-test.mjs' ],
    [ '@overkill-dev/test/property', 'supervisor-property.mjs' ],
    [ '@overkill-dev/engine', 'supervisor-engine.mjs' ]
] as const;
const activeSupervisor = createStoredValue<Supervisor | null>(null);

function readPackagedSupervisorExports(): Supervisor {
    const supervisor = activeSupervisor.read();
    if (supervisor === null) {
        throw new Error('Packaged supervisor is unavailable.');
    }
    return supervisor;
}

function isSupervisor(value: unknown): value is Supervisor {
    return typeof value === 'object' && value !== null &&
        typeof Reflect.get(value, 'runNodeSupervisedChild') === 'function' &&
        [ 'authoring', 'property', 'engine' ].every(function hasSdk(name) {
            return Object.hasOwn(value, name);
        });
}

function installSdkRoutes(
    resolve: (specifier: string) => string,
    archive: ReadonlyMap<string, Uint8Array>
): ReturnType<typeof installPackagedSdkRoutes> {
    const routes = new Map(sdkEntries.map(function route([ specifier, name ]) {
        if (!archive.has(name)) {
            throw new Error('Missing packaged supervisor SDK.');
        }
        const facade = new URL(name, root);
        return [ resolve(specifier), facade.href ];
    }));
    return installPackagedSdkRoutes(routes);
}

function attachPackagedSupervisor(
    supervisor: Supervisor,
    archive: ReadonlyMap<string, Uint8Array>,
    setup: AsyncDisposableStack
): void {
    activeSupervisor.write(supervisor);
    setup.defer(function releaseSupervisor() {
        activeSupervisor.write(null);
    });
    const routes = installSdkRoutes(import.meta.resolve, archive);
    setup.defer(routes.deregister.bind(routes));
}

async function preparePackagedSupervisor(cwd: string): Promise<AsyncDisposableStack | null> {
    await using setup = new AsyncDisposableStack();
    const runtime = await activatePackagedRuntime(cwd, runtimeLocation, setup);
    if (runtime === null || !isSupervisor(runtime.exports)) {
        return null;
    }
    attachPackagedSupervisor(runtime.exports, runtime.archive, setup);
    return setup.move();
}

async function tryPackagedSupervisor(cwd: string): Promise<AsyncDisposableStack | null> {
    try {
        return await preparePackagedSupervisor(cwd);
    } catch {
        return null;
    }
}

async function runPackagedSupervisor(cwd: string): Promise<boolean> {
    if (!canActivatePackagedRuntime()) {
        return false;
    }
    await using supervisor = await tryPackagedSupervisor(cwd);
    if (supervisor === null) {
        return false;
    }
    await readPackagedSupervisorExports().runNodeSupervisedChild();
    return true;
}

export const packagedSupervisorRuntime = { readPackagedSupervisorExports, runPackagedSupervisor };
