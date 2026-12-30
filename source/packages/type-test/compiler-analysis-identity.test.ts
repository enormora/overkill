import { basename } from 'node:path';
import { suite, table, test } from '@overkill-dev/test';
import {
    compilerAnalysisIdentityUsing,
    type BackendModuleEntry,
    type CompilerIdentityRuntime
} from './compiler-analysis-identity.ts';

const metadata = { name: '@overkill-dev/type-test', version: '1.0.0', directory: '/project' };
const readingFiles = new Map([ [ 'compiler.js', 'compiler code' ], [ 'parser.ts', 'parser code' ] ]);

function createModuleEntry(name: string, regular: boolean): BackendModuleEntry {
    return {
        name,
        isFile() {
            return regular;
        }
    };
}

function createRuntime(
    moduleEntries: readonly BackendModuleEntry[],
    contents: ReadonlyMap<string, string>
): CompilerIdentityRuntime {
    return {
        versions: { node: '24.0.0', v8: '13.6.0' },
        async metadata() {
            return metadata;
        },
        async entries() {
            return moduleEntries;
        },
        async read(file) {
            const source = contents.get(basename(file.pathname));
            if (source === undefined) {
                throw new Error('Missing backend module.');
            }
            return Buffer.from(source);
        }
    };
}

export const testNode = suite('compiler analysis identity', [
    test(
        'ignores declarations and tests and retains the same key across file enumeration orders',
        async function (scope) {
            const backend = [ createModuleEntry('parser.ts', true), createModuleEntry('compiler.js', true) ];
            const mixed = [
                createModuleEntry('compiler.test.ts', true),
                createModuleEntry('parser.d.ts', true),
                ...backend
            ];
            const identity = await compilerAnalysisIdentityUsing(createRuntime(mixed, readingFiles));
            scope.assert.equal(identity, 'fac0ba279fa1a17b33ca007e78abda710049c5c28cfbb6fd6f701c9980c5a8c1');
            const actual = await compilerAnalysisIdentityUsing(createRuntime(backend.toReversed(), readingFiles));
            scope.assert.equal(
                actual,
                identity
            );
            return scope.assert.collect();
        }
    ),
    test('invalidates an existing key when a backend module changes', async function (scope) {
        const backend = [ createModuleEntry('compiler.js', true), createModuleEntry('parser.ts', true) ];
        const identity = await compilerAnalysisIdentityUsing(createRuntime(backend, readingFiles));
        const changed = new Map(readingFiles);
        changed.set('compiler.js', 'changed compiler');
        scope.assert.notEqual(await compilerAnalysisIdentityUsing(createRuntime(backend, changed)), identity);
        return scope.assert.collect();
    }),
    table({
        title: 'disables reuse when the backend cannot be fingerprinted',
        cases: [
            { name: 'linked module', entries: [ 'compiler.js' ], regular: false },
            { name: 'missing module', entries: [ 'missing.ts' ], regular: true }
        ],
        caseTitle({ name }) {
            return name;
        },
        async test(scope) {
            const { entries, regular } = scope.parameters;
            const backend = entries.map(function entry(name) {
                return createModuleEntry(name, regular);
            });
            scope.assert.null(await compilerAnalysisIdentityUsing(createRuntime(backend, readingFiles)));
            return scope.assert.collect();
        }
    }),
    test('disables reuse when package metadata is unavailable', async function (scope) {
        const runtime = createRuntime([], readingFiles);
        scope.assert.null(
            await compilerAnalysisIdentityUsing({
                ...runtime,
                async metadata() {
                    return null;
                }
            })
        );
        return scope.assert.collect();
    })
]);
