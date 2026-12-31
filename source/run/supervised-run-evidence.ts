import type { RetryArtifactPolicy } from '../config/execution.ts';
import type { ActiveBoundaryWork } from '../engine/run-artifact.ts';
import type { PerTestResult, RunArtifact } from '../engine/run-result.ts';
import { caseAttemptHistory } from '../engine/test-attempt-history.ts';
import type { ResourceCheckSnapshot } from '../resource-check-protocol.ts';
import { resourceCheckSnapshotKey } from '../resource-check-snapshot.ts';
import { createStoredList } from '../stored-value.ts';
import {
    createBoundaryArtifactCapture,
    unknownBoundaryMetadata,
    type BoundaryArtifactCapture,
    type SupervisedBoundaryMetadata
} from './boundary-artifact-capture.ts';
import { retainedRetryArtifacts } from './retry-artifact-retention.ts';
import { createSupervisedOutputCapture } from './supervised-output-capture.ts';

export type SupervisedEvidenceBoundary = () => SupervisedBoundaryMetadata;

export type SupervisedRunEvidence = {
    readonly resourceChecks: () => readonly ResourceCheckSnapshot[];
    readonly recordResourceCheck: (snapshot: ResourceCheckSnapshot) => void;
    readonly artifacts: () => readonly RunArtifact[];
    readonly caseArtifacts: BoundaryArtifactCapture['forAttempt'];
    readonly recordBoundaryFailure: BoundaryArtifactCapture['recordFailure'];
    readonly recordArtifact: BoundaryArtifactCapture['recordArtifact'];
    readonly retainAttemptArtifacts: (result: PerTestResult, attempts: readonly PerTestResult[]) => void;
    readonly recordCapturedOutput: (
        activeWork: readonly ActiveBoundaryWork[],
        stream: 'stderr' | 'stdout',
        chunk: Uint8Array,
        capturedAtMicroseconds: number
    ) => void;
};

export function createSupervisedRunEvidence(
    artifactPolicy: RetryArtifactPolicy,
    outputLimitBytes: number,
    activeBoundaryWork: () => readonly ActiveBoundaryWork[],
    boundary: SupervisedEvidenceBoundary = unknownBoundaryMetadata
): SupervisedRunEvidence {
    const artifacts = createStoredList<RunArtifact>();
    const resourceChecks = new Map<string, ResourceCheckSnapshot>();
    const output = createSupervisedOutputCapture(outputLimitBytes);
    const boundaryCapture = createBoundaryArtifactCapture(artifacts, boundary, activeBoundaryWork);

    return {
        resourceChecks() {
            return Array.from(resourceChecks.values());
        },
        recordResourceCheck(snapshot) {
            const key = resourceCheckSnapshotKey(snapshot);
            if ((resourceChecks.get(key)?.revision ?? -1) < snapshot.revision) {
                resourceChecks.set(key, snapshot);
            }
        },
        artifacts: artifacts.read,
        caseArtifacts: boundaryCapture.forAttempt,
        recordBoundaryFailure: boundaryCapture.recordFailure,
        recordArtifact: boundaryCapture.recordArtifact,
        retainAttemptArtifacts(result, attempts) {
            const retained = retainedRetryArtifacts(
                artifacts.read(),
                [ caseAttemptHistory(result, attempts) ],
                artifactPolicy
            );
            artifacts.write(retained);
        },
        recordCapturedOutput(activeWork, stream, chunk, capturedAtMicroseconds) {
            artifacts.append(output.record(activeWork, stream, chunk, capturedAtMicroseconds));
        }
    };
}
