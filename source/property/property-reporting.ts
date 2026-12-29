import { propertyReplayWitness } from '../test-backbone/property-execution-host.ts';
import type {
    PropertyExecutionHost,
    PropertyInvocationEvidence,
    PropertyInvocationSummary
} from '../packages/engine/engine.entry-point.ts';
import { propertySeed } from './property-random.ts';
import type { PropertyInvocationContext } from './property-execution-result.ts';
import type { PropertyWork } from './property-work.ts';
import type { PropertyCoverage } from './property-coverage.ts';

type PropertyReporting = {
    readonly host: PropertyExecutionHost;
    readonly publish: (status: PropertyInvocationSummary['status'], exhaustive: number | null) => Promise<void>;
};
export function createPropertyReporting(
    context: PropertyInvocationContext,
    work: PropertyWork,
    coverage: PropertyCoverage,
    diagnostics: PropertyInvocationEvidence['diagnostics']
): PropertyReporting {
    let domainSize: number | null = null;
    const witness = propertyReplayWitness(context.host);
    const witnessSeed = witness === null ? null : witness.seed;
    const runSeed = context.host.seed.toString();
    const invocationSeed = propertySeed(context.host, context.identity);
    let last: PropertyInvocationEvidence = {
        summary: null,
        confirmedWitness: null,
        shrinkStatus: null,
        identity: context.identity,
        original: null,
        retained: null,
        diagnostics: []
    };
    function summary(status: PropertyInvocationSummary['status']): PropertyInvocationSummary {
        const accounting = work.snapshot();
        return {
            status,
            trial: work.trialPosition(),
            runSeed,
            propertySeed: invocationSeed,
            witnessSeed,
            seedVersion: 'property-v1',
            accounting,
            coverage: coverage.snapshot(),
            exhaustive: domainSize === null
                ? null
                : {
                    domainSize,
                    executed: accounting
                        .phases
                        .exhaustive
                        .executed,
                    traversal: status === 'completed' || status === 'coverage-unmet' ? 'complete' : 'incomplete'
                }
        };
    }
    const host = {
        ...context.host,
        async recordEvidence(evidence: PropertyInvocationEvidence) {
            last = evidence;
            await context.host.recordEvidence({
                ...evidence,
                summary: evidence.summary ?? summary('in-progress'),
                diagnostics: [ ...diagnostics, ...evidence.diagnostics ]
            });
        }
    };

    return {
        async publish(status: PropertyInvocationSummary['status'], exhaustive: number | null) {
            domainSize = exhaustive ?? domainSize;
            const current = summary(status);
            await host.recordEvidence({ ...last, summary: current });
        },
        host: {
            ...host,
            async evaluateTrial(...[ body, signal ]) {
                work.execute();
                const position = work.trialPosition();
                if (position === null) {
                    throw new Error('Property trial position is unavailable after admission.');
                }
                await host.recordEvidence({ ...last, summary: summary('in-progress') });
                return await host.evaluateTrial(body, signal, { invocation: context.identity, position });
            }
        }
    };
}
