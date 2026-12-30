import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { suite, test } from '@overkill-dev/test';

import { benchmarkHtmlFixture } from '../../../test-support/benchmark-html-fixture.ts';
import { createReportingContext } from '../../../engine/reporting-context.ts';
import { openTestWorkspace } from '../../../test-support/test-workspace.ts';
import { createBenchmarkHtmlReporter } from '../../../reporters/benchmark-html-reporter.ts';

export const testNode = suite('benchmark HTML output integration', [
    test('writes a self-contained report and replaces it atomically', async function (scope) {
        const outputFile = join(await openTestWorkspace(scope.cleanup), 'nested/report.html');
        const reporter = createBenchmarkHtmlReporter({ outputFile })(
            createReportingContext({ projectRoot: process.cwd() })
        );
        await reporter.onResult({
            result: benchmarkHtmlFixture('first'),
            context: { id: null, startedAt: null, facts: null }
        });
        await reporter.onResult({
            result: benchmarkHtmlFixture('replacement'),
            context: { id: null, startedAt: null, facts: null }
        });
        const html = await readFile(outputFile, 'utf8');
        scope.assert.includes(html, 'replacement');
        scope.assert.includes(html, 'renderBenchmarkCharts');
        scope.assert.includes(html, 'metric-selection');
        scope.assert.equal(html.includes('<script src='), false);
        return scope.assert.collect();
    })
]);
