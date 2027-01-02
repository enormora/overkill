import type { MetricReading } from '../engine/benchmark-metrics.ts';
import type { AvailableChildrenUsage, ChildrenUsage, UnavailableChildrenUsage } from './children-usage.ts';
import type { MetricDeclaration } from './measurement-types.ts';
import { availableMetric, unavailableMetric } from './metric-reading.ts';

export type CommandUsageMetric = 'cpuTotalMicroseconds' | 'peakResidentSetBytes';
export type CommandUsageReadings = Readonly<Record<CommandUsageMetric, MetricReading>>;
type ObservableUsage = AvailableChildrenUsage & { readonly isGroupRunning: (pid: number) => boolean; };
export type CommandUsageSource = ObservableUsage | UnavailableChildrenUsage;
export type CommandUsageObservation = {
    readonly launched: () => void;
    readonly exited: (pid: number | null) => CommandUsageReadings;
};

const collector = 'finished-children-v1';
const cpuProvenance = { collector, scope: 'process', unit: 'microseconds' } as const;
export const commandCpuDeclaration: MetricDeclaration<CommandUsageMetric> = {
    name: 'cpuTotalMicroseconds',
    ...cpuProvenance
};
const peakProvenance = { collector, scope: 'process', unit: 'bytes' } as const;

export function unavailableCommandUsage(reason: string): CommandUsageReadings {
    return {
        cpuTotalMicroseconds: unavailableMetric(reason, cpuProvenance),
        peakResidentSetBytes: unavailableMetric(reason, peakProvenance)
    };
}

function peakReading(peakBytes: number, launcherPeakBytes: number): MetricReading {
    return peakBytes > launcherPeakBytes
        ? availableMetric(peakBytes, peakProvenance)
        : unavailableMetric(
            `The command used no more memory than the process that launched it (${launcherPeakBytes} bytes or less).`,
            peakProvenance
        );
}

function finishedCommandUsage(before: ChildrenUsage, after: ChildrenUsage, launcherPeak: number): CommandUsageReadings {
    return {
        cpuTotalMicroseconds: availableMetric(after.cpuMicroseconds - before.cpuMicroseconds, cpuProvenance),
        peakResidentSetBytes: peakReading(
            after.peakResidentSetBytes,
            Math.max(before.peakResidentSetBytes, launcherPeak)
        )
    };
}

export function observeCommandUsage(source: CommandUsageSource): CommandUsageObservation {
    if (source.availability === 'unavailable') {
        return {
            launched() {
                return undefined;
            },
            exited() {
                return unavailableCommandUsage(source.reason);
            }
        };
    }
    const before = source.children();
    let launcherPeakBytes = 0;
    return {
        launched() {
            launcherPeakBytes = source.launcherPeakBytes();
        },
        exited(pid) {
            return pid !== null && source.isGroupRunning(pid)
                ? unavailableCommandUsage('The command left processes running when it exited.')
                : finishedCommandUsage(before, source.children(), launcherPeakBytes);
        }
    };
}
