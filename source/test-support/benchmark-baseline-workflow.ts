import type { BenchmarkCalibrationResult } from '../bench/calibration-schema.ts';
import type { BenchmarkHostSnapshot } from '../bench/benchmark-host-snapshot.ts';
import { createRunCoordinator } from '../run/run-coordinator.entry-point.ts';
import type { RunOrchestrator } from '../run/run-orchestrator-types.ts';
import { createDefaultRunDependencies } from '../run/run-orchestrator.entry-point.ts';

export function createBenchmarkWorkflowRunner(): RunOrchestrator {
    const dependencies = createDefaultRunDependencies();
    const hostSnapshots = new Map<number, Promise<BenchmarkHostSnapshot>>();
    const calibrations = new Map<string, Promise<BenchmarkCalibrationResult>>();
    return createRunCoordinator({
        ...dependencies,
        async collectBenchmarkHost(request) {
            const key = request.timeoutMilliseconds;
            const snapshot = hostSnapshots.get(key) ?? Promise.resolve(dependencies.collectBenchmarkHost(request));
            hostSnapshots.set(key, snapshot);
            return await snapshot;
        },
        async collectBenchmarkCalibration(request) {
            const { cwd, profile } = request;
            const key = JSON.stringify([ cwd, profile.execution, profile.timeouts.collectionMilliseconds ]);
            const calibration = calibrations.get(key) ?? dependencies.collectBenchmarkCalibration(request);
            calibrations.set(key, calibration);
            return await calibration;
        }
    })
        .orchestrator;
}
