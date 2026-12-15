import { createClock } from '@enormora/clock';
import { withRunIdentity } from '../execution-ownership.ts';
import { createReporterDispatcher, type ReporterDelivery } from '../engine/reporter-dispatcher.ts';
import { createBriefFinalResultReporter } from '../reporters/brief-final-result-reporter.ts';
import { withInspectedFailureFollowUp } from './run-inspection.ts';
import { createMergedRecordStorage } from './merged-record-storage.entry-point.ts';
import { maintainHistory } from './history-maintenance.ts';
import type { MergeResultsCommand, MergedRunRecord } from './merge-results-types.ts';
import { formatRunnerErrorDiagnostics } from './command-line-command.ts';
import { RunCollectionError } from './run-errors.ts';

type MergedStorage = Awaited<ReturnType<typeof createMergedRecordStorage>>['storage'];
export type MergedRecordOutcome = {
    readonly record: MergedRunRecord;
    readonly diagnostics: readonly string[];
};
function mergeDispatcher(): ReturnType<typeof createReporterDispatcher> {
    return createReporterDispatcher({
        wallClock: createClock(),
        stdout: {
            writeLine(line) {
                process.stdout.write(`${line}\n`);
            }
        },
        stderr: {
            writeLine(line) {
                process.stderr.write(`${line}\n`);
            }
        }
    });
}
async function deliverResult(storage: MergedStorage, delivery: ReporterDelivery): Promise<void> {
    try {
        storage.retainErrors(await delivery.reportResult(storage.current().result));
    } finally {
        storage.retainErrors(await delivery.disposeReporters());
    }
}
async function completeMerge(
    command: MergeResultsCommand,
    storage: MergedStorage,
    dispatcher: MergedSessionRuntime['dispatcher']
): Promise<MergedRunRecord> {
    await storage.persist('started');
    const profile = command.config.profiles[storage.current().facts.execution.profile];
    const delivery = await dispatcher.createFinalDelivery(
        profile?.reporters ?? command.config.reporters ?? [],
        command.config.outputRenderer,
        storage.current().facts,
        createBriefFinalResultReporter()
    );
    const record = storage.current();
    await withInspectedFailureFollowUp(record, command, async function deliverRecordedResult() {
        await deliverResult(storage, delivery);
    });
    await storage.persist('completed');
    return storage.current();
}
async function runMerge(
    command: MergeResultsCommand,
    storage: MergedStorage,
    dispatcher: MergedSessionRuntime['dispatcher']
): Promise<MergedRunRecord> {
    try {
        return await completeMerge(command, storage, dispatcher);
    } catch (error: unknown) {
        const failure = new RunCollectionError('Merged result delivery interrupted.', { cause: error }, 'reporter');
        storage.retainErrors([ failure.runnerError() ]);
        await storage.persist('interrupted');
        throw error;
    } finally {
        await storage.release();
    }
}
export type MergedSessionRuntime = {
    readonly dispatcher: Pick<
        ReturnType<typeof createReporterDispatcher>,
        'createFinalDelivery' | 'trackRunnerErrorDelivery'
    >;
    readonly maintain: typeof maintainHistory;
};
export async function runMergedRecordSession(
    command: MergeResultsCommand,
    storage: MergedStorage,
    runtime: MergedSessionRuntime
): Promise<MergedRecordOutcome> {
    const { dispatcher } = runtime;
    const tracked = await dispatcher.trackRunnerErrorDelivery(async function deliverMergedRecord() {
        return await withRunIdentity(storage.current(), async function deliverOwnedMerge() {
            return await runMerge(command, storage, dispatcher);
        });
    });
    const maintenance = await runtime.maintain(
        { projectRoot: command.cwd, config: command.config },
        performance.now.bind(performance)
    );
    return {
        record: tracked.result,
        diagnostics: [
            ...formatRunnerErrorDiagnostics(tracked.result.result.runnerErrors.filter(function undelivered(error) {
                return !tracked.deliveredRunnerErrors.includes(error);
            })),
            ...maintenance
        ]
    };
}

export async function executeMergedRecord(
    command: MergeResultsCommand,
    initial: MergedRunRecord
): Promise<MergedRecordOutcome> {
    const resolved = await createMergedRecordStorage(command, initial);
    return await runMergedRecordSession(resolved.command, resolved.storage, {
        dispatcher: mergeDispatcher(),
        maintain: maintainHistory
    });
}
