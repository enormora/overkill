import { suite, table, test } from '@overkill-dev/test';
import { decodeRecordEvidence, encodeMergedEvidence, encodeRecordEvidence } from './record-evidence-wire.ts';

const directory = '/project/store';

type RecordedAttachment = {
    readonly payload: {
        readonly kind: 'runtime-attachment';
        readonly content: { readonly kind: 'file'; readonly path: string; };
    };
};

function recordedAttachment(file: string): RecordedAttachment {
    return { payload: { kind: 'runtime-attachment', content: { kind: 'file', path: file } } };
}

export const testNode = suite('portable record evidence', [
    table({
        title: 'writes typed file locations relative to the selected store',
        cases: [
            { file: 'store/runs/run/data', location: { kind: 'store-relative', path: 'runs/run/data' } },
            { file: 'external/data', location: { kind: 'external', path: '/project/external/data' } }
        ],
        test(scope) {
            const { file, location } = scope.parameters;
            const record = { version: 3, result: { artifacts: [ recordedAttachment(file) ] } };
            const stored = encodeRecordEvidence(record, directory, '/project');
            scope.assert.deepEqual(stored, {
                version: 3,
                result: {
                    artifacts: [ {
                        payload: { kind: 'runtime-attachment', content: { kind: 'file', path: location } }
                    } ]
                }
            });
            return scope.assert.collect();
        }
    }),
    test('keeps only same-store evidence portable during a merge', function (scope) {
        const file = 'runs/shard/data';
        const sources = [
            { projectRoot: '/project', storeDirectory: directory, count: 1 },
            { projectRoot: '/other', storeDirectory: '/other/store', count: 1 }
        ];
        const result = { artifacts: [ recordedAttachment(file), recordedAttachment(file) ] };
        const merged = encodeMergedEvidence({ version: 3, lineage: [], artifactSources: sources, result }, directory);
        scope.assert.deepEqual(decodeRecordEvidence(merged), {
            version: 3,
            lineage: [],
            result: { artifacts: [ recordedAttachment(file), recordedAttachment('/other/store/runs/shard/data') ] }
        });
        return scope.assert.collect();
    })
]);
