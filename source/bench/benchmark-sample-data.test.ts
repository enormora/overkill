import { suite, test } from '@overkill-dev/test';

import { schemaIssueMessage } from '../test-support/schema-issue-message.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';
import { availableMetric } from './metric-reading.ts';
import { readRawBenchmarkSamples } from './benchmark-sample-data.ts';
import { currentMeasurementContext } from './measurement-context.ts';

installNodePlatform();

const reading = availableMetric(7, { collector: 'custom', scope: 'custom', unit: 'ticks' });
export const testNode = suite('versioned benchmark samples', [
    test('rejects unversioned attachments instead of guessing attribution', function (scope) {
        scope.assert.throws(function unversionedSamples() {
            readRawBenchmarkSamples({ value: [ reading ] });
        }, {
            message: schemaIssueMessage([
                { code: 'invalid_value', values: [ 1 ], path: [ 'version' ], message: 'Invalid input: expected 1' },
                {
                    expected: 'record',
                    code: 'invalid_type',
                    path: [ 'metrics' ],
                    message: 'Invalid input: expected record, received undefined'
                },
                { code: 'unrecognized_keys', keys: [ 'value' ], path: [], message: 'Unrecognized key: "value"' }
            ])
        });
        return scope.assert.collect();
    }),
    test('preserves invocation and target identity in current envelopes', function (scope) {
        const context = currentMeasurementContext();
        const attribution = {
            invocation: { ...context.invocation, index: 9 },
            target: { ...context.target.identity, document: 'document-one' }
        };
        const parsed = readRawBenchmarkSamples({ version: 1, metrics: { value: [ { reading, attribution } ] } });
        scope.assert.deepEqual(parsed.metrics.value ?? [], [ { reading, attribution } ]);
        return scope.assert.collect();
    }),
    test('rejects unsupported formats instead of treating metadata as metrics', function (scope) {
        scope.assert.throws(function () {
            readRawBenchmarkSamples({ version: 3, metrics: {} });
        }, {
            message: schemaIssueMessage([ {
                code: 'invalid_value',
                values: [ 1 ],
                path: [ 'version' ],
                message: 'Invalid input: expected 1'
            } ])
        });
        return scope.assert.collect();
    })
]);
