import { resolve } from 'node:path';
import { defineReporter } from '@overkill-dev/engine';
import { z } from 'zod/v4';
import { performanceCases, startupCases } from '../../benchmarks/performance-cases.ts';
import { captureReference, referenceSampleCount } from '../../benchmarks/performance-evidence.ts';

import { createNodeFileStore } from '../../file-store.ts';

const jsonIndentation = 4;
const caseIds = [
    ...startupCases,
    ...performanceCases.map(function (spec) {
        return spec.id;
    })
];

function referenceCaseId(title: string, parameter: string | undefined): string {
    return parameter === undefined ? title : z.string().parse(JSON.parse(parameter));
}

export const performanceReferenceReporter = defineReporter(function () {
    const path = resolve('target/performance/reference.json');
    const files = createNodeFileStore();
    return {
        kind: 'final-result',
        name: 'performance-reference',
        sinks: [ { kind: 'file', path } ],
        dispose: null,
        async onResult({ result }) {
            if (result.status !== 'passed') {
                return;
            }
            const entries = result.perTest.map(function ({ id, benchmark, verdict }) {
                return {
                    title: id.title,
                    benchmark: benchmark === null ? null : {
                        ...benchmark,
                        workload: { name: referenceCaseId(id.title, benchmark.workload.params.id) }
                    },
                    verdict
                };
            });
            const reference = captureReference(
                { entries, status: result.status, errors: [] },
                { caseIds, samples: referenceSampleCount, fixedCases: new Map() }
            );
            await files.write(path, `${JSON.stringify(reference, null, jsonIndentation)}\n`);
        }
    };
});
