import { formatCaseLabel, type CaseId } from '../test-backbone/identity.ts';
import type { OutputLineIntent } from '../engine/reporter-output.ts';
import { formatSourceLocation, type ReportingContext } from '../engine/reporting-context.ts';
import type { TestFailure } from '../engine/run-result.ts';
import {
    createBriefExcerptOmissions,
    renderBriefFailureExcerpt,
    type BriefExcerptOmissions
} from './brief-failure-excerpt.ts';
import { stdout } from './brief-reporter-rendering.ts';
import { primaryFailureSourceLocation } from './failure-location.ts';
import { formatFailureSummary } from './failure-summary.ts';

export type BriefFailureRendering = {
    readonly context: ReportingContext;
    readonly omissions: BriefExcerptOmissions;
};

export function createBriefFailureRendering(context: ReportingContext): BriefFailureRendering {
    return { context, omissions: createBriefExcerptOmissions() };
}

function failureIntent(
    id: CaseId,
    failure: TestFailure,
    context: ReportingContext
): OutputLineIntent {
    const title = formatCaseLabel(id);
    const location = primaryFailureSourceLocation(failure);
    const locationText = location === null ? null : formatSourceLocation(location, context);
    const origin = locationText === null ? title : `${locationText} ${title}`;

    return stdout(`fail ${origin}: ${formatFailureSummary(failure)}`, {
        location,
        severity: 'error',
        title
    });
}

export function failureIntents(
    id: CaseId,
    failure: TestFailure,
    rendering: BriefFailureRendering
): readonly OutputLineIntent[] {
    const { context, omissions } = rendering;
    return [
        failureIntent(id, failure, context),
        ...renderBriefFailureExcerpt(failure, context, omissions).map(function excerptLine(line) {
            return stdout(`  ${line}`, null);
        })
    ];
}
