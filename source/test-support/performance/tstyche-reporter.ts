import { defineReporter } from '@overkill-dev/engine';
import { verifyTstycheComparison } from '../../benchmarks/performance-evidence.ts';

export const tstycheComparisonReporter = defineReporter(function () {
    return {
        kind: 'final-result',
        name: 'tstyche-comparison',
        sinks: [],
        dispose: null,
        onResult({ result }) {
            if (result.status !== 'passed') {
                return;
            }
            const entries = result.perTest.map(function ({ id, benchmark, verdict }) {
                return {
                    title: id.title,
                    benchmark: benchmark === null ? null : {
                        ...benchmark,
                        workload: { name: id.title }
                    },
                    verdict
                };
            });
            verifyTstycheComparison(
                { entries, status: result.status, errors: [] },
                {
                    caseIds: entries.map(function (entry) {
                        return entry.title;
                    }),
                    samples: 20,
                    fixedCases: new Map()
                }
            );
        }
    };
});
