import { test } from '@overkill-dev/test';
import { createReportingContext } from '../../../../engine/reporting-context.ts';

const reportersSubpath = await import('../../../../packages/test/reporters.entry-point.ts');

function reporterSubpathOutputs(): readonly string[] {
    const context = createReportingContext({ projectRoot: null });
    const line = reportersSubpath.createLineReporter()(context);
    const brief = reportersSubpath.createBriefReporter()(context);
    const briefFinal = reportersSubpath.createBriefFinalResultReporter()(context);
    const dot = reportersSubpath.createDotReporter()(context);
    const progress = reportersSubpath.createLineProgressReporter()(context);
    const tree = reportersSubpath.createLineTreeReporter()(context);
    const githubActions = reportersSubpath.createGithubActionsOutputRenderer()(context);

    return [
        line.name,
        brief.name,
        briefFinal.name,
        dot.name,
        progress.name,
        tree.name,
        githubActions.render({
            annotation: null,
            kind: 'stdout-line',
            role: 'primary',
            text: 'hello'
        })
    ];
}

export const testNode = test('@overkill-dev/test/reporters exposes current built-in factories', function (scope) {
    scope.assert.deepEqual(
        Object.keys(reportersSubpath).toSorted(function alphabetically(left, right) {
            return left.localeCompare(right);
        }),
        [
            'createBenchmarkHtmlReporter',
            'createBriefFinalResultReporter',
            'createBriefReporter',
            'createDotReporter',
            'createGithubActionsOutputRenderer',
            'createLineProgressReporter',
            'createLineReporter',
            'createLineTreeReporter'
        ]
    );
    scope.assert.deepEqual(reporterSubpathOutputs(), [
        'line',
        'brief',
        'brief-final-result',
        'dot',
        'progress',
        'tree',
        'hello'
    ]);

    return scope.assert.collect();
});
