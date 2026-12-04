import { hash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import Module, { createRequire } from 'node:module';
import { join } from 'node:path';
import { cachedDataVersionTag } from 'node:v8';
import { Script } from 'node:vm';

async function loadBytecodeSource(directory, name) {
    await writeFile(
        join(directory, 'native-import.cjs'),
        'exports.loadNativeModule = (request, options) => import(request, options);\n'
    );
    const filename = join(directory, `${name}.cjs`);
    const source = await readFile(filename, 'utf8');
    const compiled = new Script(Module.wrap(source), { filename });
    const commonJs = { exports: {} };
    compiled.runInThisContext()(commonJs.exports, createRequire(filename), commonJs, filename, directory);
    return { source, compiled, runtime: await commonJs.exports };
}

export async function buildRuntimeBytecode(directory, name) {
    const { source, compiled, runtime } = await loadBytecodeSource(directory, name);
    if (name === 'command-line') {
        await runtime.createCliRunner();
    } else if (name === 'worker') {
        await runtime.workerStartup();
        await runtime.warmWorkerExecution();
    }
    const bytecode = compiled.createCachedData();
    await Promise.all([
        writeFile(join(directory, `${name}-bytecode.blob`), bytecode.toString('base64')),
        writeFile(
            join(directory, `${name}-manifest.json`),
            JSON.stringify({
                source: hash('sha256', source),
                bytecode: hash('sha256', bytecode),
                encoding: 'base64',
                version: cachedDataVersionTag()
            })
        )
    ]);
    return runtime;
}
