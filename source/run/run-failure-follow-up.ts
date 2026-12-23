import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { withFailureFollowUp } from '../engine/failure-follow-up-context.ts';
import type { RunResult, FailureFollowUp } from '../engine/run-result.ts';
import { createStoredValue, type StoredValue } from '../stored-value.ts';
import { discoveredRecordedWork, recordedRunPlan } from './recorded-run-plan.ts';
import type { ResolvedRun, RunCollectionSource, RunPolicySource } from './run-types.ts';
import {
    mayRenderOperand,
    selectFailureRerun,
    type InvocationContext,
    type InvocationNamespace
} from './failure-rerun.ts';
import { nodeFollowUpFiles, type FollowUpFiles } from './follow-up-files.ts';
import { selectWitnessReplay } from './failure-witness-replay.ts';

type Evidence = {
    readonly tests: RunResult['perTest'];
    readonly entries: Promise<readonly FailureFollowUp[]>;
};
type Resolution = {
    readonly namespace: InvocationNamespace;
    readonly configPath: string;
    readonly run: StoredValue<ResolvedRun | null>;
    readonly evidence: StoredValue<Evidence | null>;
    readonly files: FollowUpFiles;
};

const runContext = new AsyncLocalStorage<Resolution | null>();

function commandContext(run: ResolvedRun, configPath: string): InvocationContext | null {
    const command = {
        cwd: run.cwd,
        configPath,
        diagnosticVolume: run.request.diagnosticVolume,
        profile: run.facts.execution.profile
    };
    const operands = [ command.cwd, configPath, command.profile, run.facts.environment.projectRoot ];
    return command.profile.startsWith('-') || !operands.every(mayRenderOperand) ? null : command;
}

type EvidencePlan = {
    readonly run: ResolvedRun;
    readonly namespace: InvocationNamespace;
    readonly command: InvocationContext;
    readonly files: FollowUpFiles;
};

async function* guideFailures(
    evidence: EvidencePlan,
    failed: RunResult['perTest'],
    artifacts: RunResult['artifacts']
): AsyncGenerator<FailureFollowUp> {
    const { run, command, namespace, files } = evidence;
    const plan = recordedRunPlan(run);
    const discovered = discoveredRecordedWork(plan);
    for (const work of failed) {
        const cases = discovered.get(work.workId.case.file) ?? [];
        const witness = await selectWitnessReplay(
            command,
            { plan, cases, projectRoot: run.facts.environment.projectRoot, files },
            artifacts,
            work
        );
        const rerun = selectFailureRerun(command, { run, namespace, cases, work: work.workId });
        const action = witness === null ? rerun : { ...witness, fallback: rerun.kind === 'rerun' ? rerun : null };
        const { attempt } = work.attempts.at(-1) ?? work.attempts[0];
        yield { workId: work.workId, attempt, action };
    }
}

async function resolveRunFollowUp(context: Resolution, result: RunResult): Promise<readonly FailureFollowUp[]> {
    const run = context.run.read();
    const failed = result.perTest.filter(function failedTest(test) {
        return test.verdict === 'fail';
    });
    if (run === null || failed.length === 0 || run.engine.kind !== 'default') {
        return [];
    }
    const command = commandContext(run, context.configPath);
    return command === null ? [] : await Array.fromAsync(
        guideFailures({ run, command, namespace: context.namespace, files: context.files }, failed, result.artifacts)
    );
}

function configOrigin(source: RunCollectionSource): RunPolicySource | null {
    if (source.kind === 'configured-source') {
        return source.source;
    }
    return source.kind === 'frozen-policy' ? source.policy.source : null;
}

async function resolveOnce(context: Resolution, result: RunResult): Promise<readonly FailureFollowUp[]> {
    const cached = context.evidence.read();
    if (cached?.tests === result.perTest) {
        return cached.entries;
    }
    const entries = resolveRunFollowUp(context, result);
    context.evidence.write({ tests: result.perTest, entries });
    return entries;
}

export function collectRunFailureFollowUp<Value>(
    namespace: InvocationNamespace,
    source: RunCollectionSource,
    execute: () => Value,
    files: FollowUpFiles
): Value {
    const policy = configOrigin(source);
    if (policy?.kind !== 'config-file' || policy.resolvedPath === null) {
        return runContext.run(null, function executeWithoutProvenance() {
            return withFailureFollowUp(null, execute);
        });
    }
    const context: Resolution = {
        configPath: path.resolve(policy.request.cwd, policy.resolvedPath),
        namespace,
        files,
        run: createStoredValue<ResolvedRun | null>(null),
        evidence: createStoredValue<Evidence | null>(null)
    };
    return runContext.run(context, function reportFailures() {
        return withFailureFollowUp(async function resolve(result) {
            return await resolveOnce(context, result);
        }, execute);
    });
}

export function observeFailureFollowUpPlan(run: ResolvedRun): void {
    runContext.getStore()?.run.write(run);
}

export function withRunFailureFollowUp<Value>(
    namespace: InvocationNamespace,
    source: RunCollectionSource,
    execute: () => Value
): Value {
    return collectRunFailureFollowUp(namespace, source, execute, nodeFollowUpFiles);
}
