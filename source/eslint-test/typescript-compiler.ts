import { readFile } from 'node:fs/promises';
import { WASI, OpenFile, File as InMemoryFile } from '@bjorn3/browser_wasi_shim';
import { API } from '@typescript/native/sync';
import { WasmTransport, type WebAssembly as CompilerWebAssembly } from '@typescript/native/wasm';
import { xoroshiro128plus } from 'pure-rand/generator/xoroshiro128plus';
import { wasmURL } from '@typescript/typescript-wasip1-wasm';

type Reactor = {
    readonly exports: {
        readonly memory: CompilerWebAssembly.Memory;
        readonly typescript_initialize: () => void;
    };
};

type WebAssemblyRuntime = {
    readonly Module: new (bytes: Uint8Array) => CompilerWebAssembly.Module;
    readonly Instance: new (module: CompilerWebAssembly.Module, imports: CompilerWebAssembly.Imports) => Reactor;
};

function isWebAssemblyRuntime(value: unknown): value is WebAssemblyRuntime {
    return typeof value === 'object' && value !== null &&
        typeof Reflect.get(value, 'Module') === 'function' && typeof Reflect.get(value, 'Instance') === 'function';
}

function getWebAssemblyRuntime(): WebAssemblyRuntime {
    const runtime: unknown = Reflect.get(globalThis, 'WebAssembly');
    if (!isWebAssemblyRuntime(runtime)) {
        throw new TypeError('The TypeScript rule parser requires WebAssembly.');
    }
    return runtime;
}

const wasm = getWebAssemblyRuntime();
const binary = new wasm.Module(await readFile(wasmURL));
const compilerSeed = 0x68_4A_1B_29;

export function createTypeScriptCompiler(cwd: string): API {
    const stdio = [
        new OpenFile(new InMemoryFile([])),
        new OpenFile(new InMemoryFile([])),
        new OpenFile(new InMemoryFile([]))
    ];
    const wasi = new WASI([], [], stdio, { debug: false });
    const random = xoroshiro128plus(compilerSeed);
    const instance = new wasm.Instance(binary, {
        wasi_snapshot_preview1: {
            ...wasi.wasiImport,
            random_get(pointer: number, length: number) {
                const { memory } = instance.exports;
                const offsets = Uint32Array.of(pointer, length);
                const bytes = new Uint8Array(memory.buffer, offsets.at(0), offsets.at(1));
                for (let index = 0; index < bytes.length; index += 1) {
                    bytes[index] = random.next();
                }
                return 0;
            }
        }
    });
    const { memory, typescript_initialize: initialize } = instance.exports;
    wasi.initialize({ exports: { memory, _initialize: initialize } });
    return new API({ transport: new WasmTransport({ instance, cwd, useCaseSensitiveFileNames: true }) });
}
