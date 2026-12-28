import { suite, test } from '@overkill-dev/test';
import { installNodePlatform } from '../../platform/install-node-platform.ts';
import {
    createCompilerAnalysisStore,
    type CompilerAnalysisEntry,
    type CompilerAnalysisStore
} from './compiler-analysis-store.ts';

installNodePlatform();

const cachePath = '/cache/project';
const projectConfigPath = '/project/tsconfig.json';
const inputs = { files: [], directories: [], probes: [], directoryEntries: [], stats: [], realPaths: [] };
const compiler = { version: '7.1.1-rc', packageUrl: 'file:///compiler', files: [], resolutions: [] };
const project = { projectConfigPath, projectFingerprint: 'configuration', inputs, sources: [] };
const entry: CompilerAnalysisEntry = {
    key: 'current',
    work: [ 'valid assertion' ],
    preparation: { compilers: [ { ...compiler, inputs } ] },
    collection: { compilers: [ { inputs, assertions: [ { accepted: true } ] } ] },
    execution: { compilers: [ project ] }
};

type MemoryStore = {
    readonly corrupt: (path: string) => void;
    readonly store: CompilerAnalysisStore;
};

function openMemoryStore(): MemoryStore {
    const records = new Map<string, string>();
    const store = createCompilerAnalysisStore({
        async read(path) {
            return records.get(path) ?? null;
        },
        async write(path, content) {
            records.set(path, content);
        }
    });
    return {
        corrupt(path) {
            const encoded = records.get(path) ?? '';
            records.set(path, `x${encoded.slice(1)}`);
        },
        store
    };
}

export const testNode = suite('compiler analysis cache storage', [
    test('restores compiler identity, project inputs, and evidence for the matching key', async function (scope) {
        const { store } = openMemoryStore();
        await store.saveCompilerAnalysis(cachePath, entry);
        const restored = await store.readCompilerAnalysis(cachePath, entry.key);
        if (restored === null) {
            throw new Error('Expected to restore the saved analysis.');
        }
        scope.assert.deepEqual(restored.compiler, compiler);
        scope.assert.deepEqual<unknown, unknown>(restored.project, project);
        scope.assert.deepEqual<unknown, unknown>(
            [ restored.preparation, restored.collection, restored.execution ],
            [ entry.preparation, entry.collection, entry.execution ]
        );
        scope.assert.deepEqual(restored.work, entry.work);
        return scope.assert.collect();
    }),
    test('rejects missing, stale, and corrupted analysis', async function (scope) {
        const { corrupt, store } = openMemoryStore();
        scope.assert.null(await store.readCompilerAnalysis(cachePath, entry.key));
        await store.saveCompilerAnalysis(cachePath, entry);
        scope.assert.null(await store.readCompilerAnalysis(cachePath, 'old'));
        corrupt(cachePath);
        scope.assert.null(await store.readCompilerAnalysis(cachePath, entry.key));
        return scope.assert.collect();
    }),
    test('continues without cached analysis when storage is unavailable', async function (scope) {
        const store = createCompilerAnalysisStore({
            async read() {
                throw new Error('Cache unavailable.');
            },
            async write() {
                throw new Error('Cache unavailable.');
            }
        });
        await store.saveCompilerAnalysis(cachePath, entry);
        scope.assert.null(await store.readCompilerAnalysis(cachePath, entry.key));
        return scope.assert.collect();
    })
]);
