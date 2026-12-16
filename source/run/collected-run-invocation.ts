import type { ResolvedRunInput } from './run-input-resolution.ts';
import { resolveRunRecordPersistence } from './run-profile-facts.ts';
import { recordedRunPlan } from './recorded-run-plan.ts';
import { finalizeRunEvidence } from './run-state-finalization.ts';
import { executeCollectedPlan } from './collected-run-execution.ts';
import type { CollectedInvocationPlan, CollectedRunContext } from './collected-run-planning.ts';
import type { RunResult } from './run-engine-primitives.ts';
import type { RunTimingMeasurement } from './run-timing-collection.ts';

type StoredCollectedInvocation = {
    readonly input: ResolvedRunInput;
    readonly plan: CollectedInvocationPlan;
};

async function bindCollectedStorage(
    context: CollectedRunContext,
    plan: CollectedInvocationPlan
): Promise<StoredCollectedInvocation> {
    const input = { ...context.input, request: plan.resolved.request };
    if (!resolveRunRecordPersistence(input.request, input.profile).persist) {
        return { input, plan };
    }
    const config = await context.dependencies.resolveStoredConfig(input.projectRoot, input.config, 'write');
    const { resolved } = plan;
    const environment = { ...resolved.facts.environment, runtimeStateDir: config.runtimeStateDir };
    return {
        input: { ...input, config },
        plan: {
            ...plan,
            resolved: { ...resolved, config, facts: { ...resolved.facts, environment } }
        }
    };
}

export async function executeCollectedInvocation(
    context: CollectedRunContext,
    invocation: CollectedInvocationPlan,
    timing: RunTimingMeasurement
): Promise<RunResult> {
    const { dependencies } = context;
    const { input, plan } = await bindCollectedStorage(context, invocation);
    const { request } = plan.resolved;
    if (request.coverage) {
        const { runRecordedCoverage } = await import('./recorded-coverage-run.ts');
        return await runRecordedCoverage({
            command: { ...context.command, request: plan.resolved.request },
            dependencies,
            async execute({ record, session }) {
                await record.recordFacts(plan.resolved.facts, recordedRunPlan(plan.resolved));
                return await executeCollectedPlan(
                    context,
                    plan,
                    timing,
                    {
                        record,
                        async finalizeResult(run, result) {
                            const covered = await session.finalize(result);
                            return await record.checkpointResult(
                                await finalizeRunEvidence(run, covered, timing)
                            );
                        }
                    }
                );
            },
            input,
            timing
        });
    }
    const { executeRecordedRun } = await import('./recorded-run.ts');
    return await executeRecordedRun(
        context.command.cwd,
        input,
        dependencies,
        async function executeRecordedInvocation(record) {
            await record?.recordFacts(plan.resolved.facts, recordedRunPlan(plan.resolved));
            return await executeCollectedPlan(
                context,
                plan,
                timing,
                {
                    record,
                    async finalizeResult(run, result) {
                        const finalized = await finalizeRunEvidence(run, result, timing);
                        return record === null ? finalized : await record.checkpointResult(finalized);
                    }
                }
            );
        }
    );
}
