import { createClock } from '@enormora/clock';
import { cancellationSignal, observeAnalysisCancellation } from './supervised-child-ipc.ts';
import { withAnalysisSignal } from './analysis-deadline.ts';
import { createNodeProcessUsageTracker } from './process-usage.ts';
import { composeNodeSupervisedChildHost } from './supervised-child-host.composition.ts';
import { runSupervisedChild } from './supervised-child.ts';

export async function runNodeSupervisedChild(): Promise<void> {
    const stopObservingCancellation = observeAnalysisCancellation();
    try {
        await withAnalysisSignal(cancellationSignal, async function runChild() {
            await runSupervisedChild(
                composeNodeSupervisedChildHost(),
                {
                    createProcessUsageTracker: createNodeProcessUsageTracker,
                    createClock,
                    readActiveResourceTypes: process.getActiveResourcesInfo
                }
            );
        });
    } finally {
        stopObservingCancellation();
    }
}
