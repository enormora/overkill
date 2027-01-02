import type { NodeProbeReport } from './process-node-readings.ts';
import { unavailableMetric } from './metric-reading.ts';

const cpuProvenance = { collector: 'node-child-cpu-v1', scope: 'process', unit: 'microseconds' } as const;
const memoryProvenance = { collector: 'node-child-memory-v1', scope: 'process', unit: 'bytes' } as const;
const heapProvenance = { ...memoryProvenance, scope: 'thread' } as const;
const loopProvenance = { collector: 'node-child-runtime-v1', scope: 'runtime', unit: 'microseconds' } as const;
const utilizationProvenance = { collector: 'node-child-runtime-v1', scope: 'thread', unit: 'ratio' } as const;

export function unavailableChildMetrics(reason: string): NodeProbeReport['metrics'] {
    return {
        processCpuUserMicroseconds: unavailableMetric(reason, cpuProvenance),
        processCpuSystemMicroseconds: unavailableMetric(reason, cpuProvenance),
        processCpuTotalMicroseconds: unavailableMetric(reason, cpuProvenance),
        residentSetBytes: unavailableMetric(reason, memoryProvenance),
        heapUsedBytes: unavailableMetric(reason, heapProvenance),
        processMaximumResidentSetBytes: unavailableMetric(reason, memoryProvenance),
        eventLoopDelayMeanMicroseconds: unavailableMetric(reason, loopProvenance),
        eventLoopDelayMaximumMicroseconds: unavailableMetric(reason, loopProvenance),
        eventLoopDelayPercentile95Microseconds: unavailableMetric(reason, loopProvenance),
        eventLoopUtilization: unavailableMetric(reason, utilizationProvenance)
    };
}
