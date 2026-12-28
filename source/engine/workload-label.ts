import type { WorkloadId } from '../test-backbone/identity.ts';

export function workloadLabel(workload: WorkloadId | null): string {
    return workload === null ? '' : ` [workload=${workload.name}]`;
}
