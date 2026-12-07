import { mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { table, suite } from '@overkill-dev/test';

import { z } from 'zod/v4';

import { propertyWorkloads, type PropertyWorkload } from '../../test-support/property-workload.ts';
import { integrationFixtureUrl } from '../../test-support/integration-sdk-build.ts';

const measurementModule = integrationFixtureUrl('source/test-support/property-workload.ts');
async function execute(args: readonly string[]): Promise<string> {
    return await new Promise(function executeDriver(resolve, reject) {
        execFile(
            process.execPath,
            [ '--disable-warning=PERM0004', ...Array.from(args) ],
            { timeout: 60_000 },
            function completed(error, stdout, stderr) {
                if (error !== null) {
                    reject(new Error('Measurement process failed.', { cause: error }));
                    return;
                }
                if (stderr !== '') {
                    reject(new Error(stderr));
                    return;
                }
                resolve(stdout);
            }
        );
    });
}
const count = z.number().int().nonnegative();
const measurement = z.strictObject({
    workload: z.enum(propertyWorkloads),
    seed: z.literal('42'),
    nodeVersion: z.string().min(1),
    size: count,
    depth: count,
    workConsumed: count.max(10_000),
    candidatesProduced: count,
    reconstructions: count,
    rejectedInputs: count,
    bodyEvaluations: count,
    checkpoints: count.positive(),
    baselineHeapBytes: count.positive(),
    maximumCheckpointHeapBytes: count.positive(),
    maximumCheckpointHeapDeltaBytes: count
});
async function measured(
    workload: PropertyWorkload,
    size: number,
    depth: number
): Promise<z.output<typeof measurement>> {
    const driver = `const {measurePropertyWorkload} = await import(${JSON.stringify(measurementModule.href)});
        console.log(JSON.stringify(measurePropertyWorkload(${JSON.stringify(workload)}, ${size}, ${depth})));`;
    const result = await execute([ '--expose-gc', '--input-type=module', '--eval', driver ]);
    return measurement.parse(JSON.parse(result));
}
export const testNode = suite(
    'property workload measurements',
    [ table({
        title: 'retains property workload measurements across execution boundaries',
        cases: propertyWorkloads.flatMap(function workloadCases(workload) {
            return [ { size: 8, depth: 2 }, { size: 64, depth: 5 } ].map(function workloadSize({ size, depth }) {
                return { workload, size, depth };
            });
        }),
        caseTitle({ workload, size, depth }) {
            return [ workload, size, depth ].map(String).join(', ');
        },
        async test(scope) {
            const { workload, size, depth } = scope.parameters;
            const first = await measured(
                workload,
                size,
                depth
            );
            const second = await measured(
                workload,
                size,
                depth
            );
            await mkdir('target/property-measurements', { recursive: true });
            await writeFile(
                `target/property-measurements/${workload}-${size}-${depth}.json`,
                JSON.stringify([ first, second ], null, 2)
            );
            scope.assert.deepEqual(
                [ first.workload, first.nodeVersion, first.size, first.depth ],
                [ workload, process.versions.node, size, depth ]
            );
            scope.assert.deepEqual(
                [
                    first.workConsumed,
                    first.candidatesProduced,
                    first.reconstructions,
                    first.rejectedInputs,
                    first.bodyEvaluations,
                    first.checkpoints
                ],
                [
                    second.workConsumed,
                    second.candidatesProduced,
                    second.reconstructions,
                    second.rejectedInputs,
                    second.bodyEvaluations,
                    second.checkpoints
                ]
            );
            scope.assert.deepEqual(
                [ first.maximumCheckpointHeapDeltaBytes, second.maximumCheckpointHeapDeltaBytes ],
                [
                    first.maximumCheckpointHeapBytes - first.baselineHeapBytes,
                    second.maximumCheckpointHeapBytes - second.baselineHeapBytes
                ]
            );
            scope.assert.deepEqual(
                { workConsumed: first.workConsumed > 0, skippedBody: first.bodyEvaluations === 0 },
                { workConsumed: true, skippedBody: workload === 'impossible' }
            );
            return scope.assert.collect();
        }
    }) ]
);
