import { suite, table, test } from '@overkill-dev/test';
import type { FrozenInputs } from './frozen-inputs.ts';
import {
    verifyKnownProjectEvidence,
    verifyObservedInputs,
    type ProjectInputAccess,
    type ProjectInputEvidence
} from './project-input-verifier.ts';

const source = '/project/source.ts';
const directory = '/project';
const missing = '/project/missing.ts';
const config = '/project/tsconfig.json';
const external = '/types/ambient.d.ts';
const entries = { files: [ 'source.ts' ], directories: [] };
const mtime = new Date(500);
const stats = { mode: 0o644, size: 12, mtime: mtime.getTime() };
const inputs: FrozenInputs = {
    files: [ { path: source, value: 'source' }, { path: missing, value: null } ],
    directories: [ { path: directory, value: true } ],
    probes: [ { path: source, value: true }, { path: missing, value: false } ],
    directoryEntries: [ { path: directory, value: entries } ],
    stats: [ { path: source, value: stats }, { path: missing, value: null } ],
    realPaths: [ { path: source, value: source } ]
};
const evidence: ProjectInputEvidence = {
    projectConfigPath: config,
    projectFingerprint: 'config',
    sources: [ { path: source, fingerprint: 'source' }, { path: external, fingerprint: 'external' } ],
    readInputs() {
        return inputs;
    }
};

function createAccess(changed: keyof FrozenInputs | null, recordProbe: (path: string) => void): ProjectInputAccess {
    return {
        readFingerprint(path) {
            if (path !== source) {
                return null;
            }
            return changed === 'files' ? 'changed' : 'source';
        },
        directoryExists() {
            return changed !== 'directories';
        },
        fileExists(path) {
            recordProbe(path);
            return changed === 'probes';
        },
        accessibleEntries() {
            return { ...entries, files: changed === 'directoryEntries' ? [] : entries.files };
        },
        stat(path) {
            return path === source ? { ...stats, mtime, size: changed === 'stats' ? 13 : stats.size } : undefined;
        }
    };
}

export const testNode = suite('compiler input verification', [
    test('reuses verified fingerprints for file probes and still checks previously missing files', function (scope) {
        const probes: string[] = [];
        const verified = verifyObservedInputs(
            inputs,
            scope.signal,
            createAccess(null, function record(path) {
                probes.push(path);
            }),
            function resolve(path) {
                return path;
            }
        );
        scope.assert.deepEqual(Array.from(verified), [ [ source, 'source' ] ]);
        scope.assert.deepEqual(probes, [ missing ]);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects drift in every recorded kind of input',
        cases: [
            { kind: 'files', path: source },
            { kind: 'directories', path: directory },
            { kind: 'probes', path: missing },
            { kind: 'directoryEntries', path: directory },
            { kind: 'stats', path: source },
            { kind: 'realPaths', path: source }
        ] as const,
        caseTitle({ kind }) {
            return kind;
        },
        test(scope) {
            const { kind, path } = scope.parameters;
            scope.assert.throws(function verifyChangedInput() {
                return verifyObservedInputs(
                    inputs,
                    scope.signal,
                    createAccess(kind, function () {
                        return undefined;
                    }),
                    function resolve(file) {
                        return kind === 'realPaths' ? '/project/replaced.ts' : file;
                    }
                );
            }, { message: `Type-test input changed after collection: ${path}` });
            return scope.assert.collect();
        }
    }),
    test('only reads source files whose fingerprints are missing from the verified inputs', async function (scope) {
        const reads: string[] = [];
        await verifyKnownProjectEvidence(evidence, scope.signal, function verifiedFiles() {
            return new Map([ [ source, 'source' ] ]);
        }, async function readFingerprint(path) {
            reads.push(path);
            return path === config ? 'config' : 'external';
        });
        scope.assert.deepEqual(reads, [ config, external ]);
        return scope.assert.collect();
    }),
    table({
        title: 'rejects changed project configuration and unverified source fingerprints',
        cases: [
            { file: config, error: 'Type-test project configuration changed after collection.' },
            { file: source, error: `Type-test source changed after collection: ${source}` }
        ],
        caseTitle({ file }) {
            return file;
        },
        async test(scope) {
            await scope.assert.rejects(async function verifyChangedEvidence() {
                await verifyKnownProjectEvidence(evidence, scope.signal, function verifyInputs() {
                    return new Map();
                }, async function readFingerprint(path) {
                    return path === scope.parameters.file ? 'changed' : 'config';
                });
            }, { message: scope.parameters.error });
            return scope.assert.collect();
        }
    })
]);
