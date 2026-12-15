import { defineConfig } from '@overkill-dev/test/config';
import { createBenchmarkHtmlReporter, createBriefReporter } from '@overkill-dev/test/reporters';
import { config as checkout } from '../../../overkill.config.ts';
import { performanceReferenceReporter } from './performance-reference-reporter.ts';
import { tstycheComparisonReporter } from './tstyche-reporter.ts';

export const config = defineConfig({
    runtimeStateDir: 'target/overkill',
    profiles: {
        'performance-reference': {
            ...checkout.profiles.performance,
            files: { include: [ 'source/benchmarks/reference.bench.test.ts' ] },
            reporters: [ createBriefReporter(), performanceReferenceReporter ]
        },
        'performance-tstyche': {
            ...checkout.profiles.performance,
            files: { include: [ 'source/benchmarks/tstyche.bench.test.ts' ] },
            reporters: [
                createBriefReporter(),
                createBenchmarkHtmlReporter({ outputFile: 'target/performance/tstyche.html' }),
                tstycheComparisonReporter
            ]
        }
    }
});
