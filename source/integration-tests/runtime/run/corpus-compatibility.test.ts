import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type TestScope, suite, test } from '@overkill-dev/test';

import { writeCorpusIndex } from '../../../test-support/corpus-index.ts';
import { propertyCorpusEntry } from '../../../test-support/property-corpus.ts';
import { capturePropertyInput } from '../../../property/property-graph.ts';
import type { CorpusRequest } from '../../../run/corpus-types.ts';
import { inspectCorpus, promoteWitness, migrateCorpus } from '../../../packages/run/run.entry-point.ts';

async function directory(cleanup: TestScope['cleanup']): Promise<string> {
    const cwd = await mkdtemp(path.join(tmpdir(), 'overkill-corpus-compatibility-'));
    cleanup(async function remove() {
        await rm(cwd, { recursive: true, force: true });
    });
    return cwd;
}
async function customInput(cleanup: TestScope['cleanup']): Promise<CorpusRequest> {
    const cwd = await directory(cleanup);
    const input: unknown = JSON.parse(
        await readFile(new URL('../../../property/fixtures/property-custom-v1.json', import.meta.url), 'utf8')
    );
    await writeFile(path.join(cwd, 'witness.json'), JSON.stringify({ ...propertyCorpusEntry, counterexample: input }));
    await writeFile(
        path.join(cwd, 'codec.mjs'),
        `export default {
        name: 'date', version: 3,
        encode(value) { return value.getTime(); },
        decode(value) { if (typeof value !== 'number') throw new Error('number required'); return new Date(value); },
        previousDecoders: [{ version: 1, decode(value) { return new Date(Number(value)); } }]
    };`
    );
    return {
        cwd,
        source: { kind: 'path' as const, path: 'witness.json' },
        codec: { kind: 'module' as const, path: 'codec.mjs', exportName: 'default' }
    };
}
type CachedWitness = {
    readonly witness: typeof propertyCorpusEntry;
    readonly entryId: string;
    readonly request: CorpusRequest;
};
async function cachedWitness(cleanup: TestScope['cleanup']): Promise<CachedWitness> {
    const cwd = await directory(cleanup);
    const witness = {
        ...propertyCorpusEntry,
        counterexample: capturePropertyInput(42, null, function () {
            return undefined;
        })
    };
    const [ entryId ] = await writeCorpusIndex(path.join(cwd, 'cache.json'), [ witness ]);
    if (entryId === undefined) {
        throw new Error('Expected fixture entryId.');
    }
    return {
        witness,
        entryId,
        request: { cwd, source: { kind: 'path' as const, path: 'cache.json' }, codec: { kind: 'built-in' as const } }
    };
}
export const testNode = suite('corpus compatibility', [
    test(
        'promotion retains historical versions while migration writes the current codec',
        async function (scope) {
            const request = await customInput(scope.cleanup);
            const promotion = await promoteWitness({
                ...request,
                destination: 'promoted.json',
                async beforeWrite() {
                    return undefined;
                }
            });
            const migration = await migrateCorpus({
                ...request,
                destination: 'migrated.json',
                async beforeWrite() {
                    return undefined;
                }
            });
            scope.assert.equal(promotion.entry.witness.counterexample.codec.version, 1);
            scope.assert.equal(migration.entry.witness.counterexample.codec.version, 3);
            scope.assert.deepEqual(promotion.entry.preview, migration.entry.preview);
            scope.assert.deepEqual(promotion.entry.witness.case, migration.entry.witness.case);
            return scope.assert.collect();
        }
    ),
    test('cache inspection diagnoses corrupt inputs', async function (scope) {
        const { request, entryId } = await cachedWitness(scope.cleanup);
        await writeFile(path.join(request.cwd, 'inputs', `${entryId}.json`), '{');
        const broken = await inspectCorpus(request);
        scope.assert.deepEqual([ broken.entries.length, broken.diagnostics.length ], [ 0, 1 ]);
        return scope.assert.collect();
    }),
    test('cache promotion requires explicit selection', async function (scope) {
        const { request, entryId, witness } = await cachedWitness(scope.cleanup);
        const inspection = await inspectCorpus(request);
        scope.assert.deepEqual([ inspection.entries.length, inspection.diagnostics.length ], [ 1, 0 ]);
        await scope.assert.rejects(async function unselected() {
            await promoteWitness({
                ...request,
                destination: 'bad.json',
                async beforeWrite() {
                    return undefined;
                }
            });
        }, { message: 'Writing requires one witness or an explicit cache entry.' });
        const result = await promoteWitness({
            ...request,
            source: { kind: 'cache-entry', path: 'cache.json', entryId },
            destination: 'selected.json',
            async beforeWrite() {
                return undefined;
            }
        });
        scope.assert.deepEqual(result.entry.witness, witness);
        return scope.assert.collect();
    })
]);
