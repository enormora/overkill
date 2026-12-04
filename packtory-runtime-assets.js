import { access } from 'node:fs/promises';
import { join } from 'node:path';

async function readRuntimeAssets(build, runtime) {
    const names = [ `${runtime}-runtime-assets.txt`, `${runtime}-runtime-licenses.txt` ];
    try {
        await access(join(build, names[0]));
    } catch (error) {
        if (error?.code === 'ENOENT') {
            return [];
        }
        throw error;
    }
    return names.map(function runtimeAsset(name) {
        return { inputFilePath: join(build, name), targetFilePath: `run/${name}` };
    });
}

export async function readRuntimeBuild(build) {
    const runtimes = [
        [ 'worker', 'workerRuntimeDependencies' ],
        [ 'worker-host', 'workerHostRuntimeDependencies' ],
        [ 'supervisor', 'supervisorRuntimeDependencies' ],
        [ 'command-line', 'commandLineRuntimeDependencies' ]
    ];
    const results = await Promise.all(runtimes.map(async function runtimeBuild([ runtime, module ]) {
        return { assets: await readRuntimeAssets(build, runtime), module, runtime };
    }));
    const available = results.filter(function isBuilt(result) {
        return result.assets.length > 0;
    });
    return {
        assets: available.flatMap(function runtimeAssets(result) {
            return result.assets;
        }),
        dependencyModules: Object.fromEntries(available.map(function dependencyModule({ module, runtime }) {
            return [ module, { javaScript: `run/${runtime}-runtime-dependencies.js` } ];
        }))
    };
}
