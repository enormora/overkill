import { suite, table, test } from '@overkill-dev/test';
import { observeCommandUsage, type CommandUsageReadings, type CommandUsageSource } from './command-usage.ts';
import type { ChildrenUsage } from './children-usage.ts';

type UsageScenario = {
    readonly before: ChildrenUsage;
    readonly after: ChildrenUsage;
    readonly launcherPeakBytes: number;
    readonly groupRunning: boolean;
};

const finishedCommand: UsageScenario = {
    before: { cpuMicroseconds: 400, peakResidentSetBytes: 1000 },
    after: { cpuMicroseconds: 1900, peakResidentSetBytes: 9000 },
    launcherPeakBytes: 5000,
    groupRunning: false
};

function usageSource(scenario: UsageScenario): CommandUsageSource {
    const readings = [ scenario.before, scenario.after ].values();
    return {
        availability: 'available',
        children() {
            return readings.next().value ?? scenario.after;
        },
        launcherPeakBytes() {
            return scenario.launcherPeakBytes;
        },
        isGroupRunning() {
            return scenario.groupRunning;
        }
    };
}

function observeScenario(scenario: UsageScenario): CommandUsageReadings {
    const observation = observeCommandUsage(usageSource(scenario));
    observation.launched();
    return observation.exited(42);
}

export const testNode = suite('command usage', [
    test('counts only the CPU time added since the observation began', function (scope) {
        scope.assert.deepEqual(observeScenario(finishedCommand).cpuTotalMicroseconds, {
            availability: 'available',
            value: 1500,
            provenance: { collector: 'finished-children-v1', scope: 'process', unit: 'microseconds' }
        });
        return scope.assert.collect();
    }),
    test('reports the largest resident set of the finished children', function (scope) {
        scope.assert.deepEqual(observeScenario(finishedCommand).peakResidentSetBytes, {
            availability: 'available',
            value: 9000,
            provenance: { collector: 'finished-children-v1', scope: 'process', unit: 'bytes' }
        });
        return scope.assert.collect();
    }),
    table({
        title: 'withholds a peak that may belong to the launcher',
        cases: [
            { name: 'below the launcher', launcherPeakBytes: 9001, earlierPeak: 0 },
            { name: 'equal to the launcher', launcherPeakBytes: 9000, earlierPeak: 0 },
            { name: 'equal to an earlier child', launcherPeakBytes: 0, earlierPeak: 9000 }
        ],
        caseTitle(scenario) {
            return scenario.name;
        },
        test(scope) {
            const { launcherPeakBytes, earlierPeak } = scope.parameters;
            const readings = observeScenario({
                ...finishedCommand,
                before: { cpuMicroseconds: 0, peakResidentSetBytes: earlierPeak },
                launcherPeakBytes
            });
            scope.assert.partialDeepEqual<unknown, unknown>(readings.peakResidentSetBytes, {
                availability: 'unavailable',
                reason: `The command used no more memory than the process that launched it (${
                    Math.max(launcherPeakBytes, earlierPeak)
                } bytes or less).`
            });
            return scope.assert.collect();
        }
    }),
    test('withholds both readings while the command left processes running', function (scope) {
        const readings = observeScenario({ ...finishedCommand, groupRunning: true });
        const reason = 'The command left processes running when it exited.';
        scope.assert.partialDeepEqual<unknown, unknown>(readings, {
            cpuTotalMicroseconds: { availability: 'unavailable', reason },
            peakResidentSetBytes: { availability: 'unavailable', reason }
        });
        return scope.assert.collect();
    }),
    test('explains why the operating system offers no usage', function (scope) {
        const reason = 'This Node.js build has no FFI support.';
        const observation = observeCommandUsage({ availability: 'unavailable', reason });
        observation.launched();
        scope.assert.partialDeepEqual<unknown, unknown>(observation.exited(42), {
            cpuTotalMicroseconds: { availability: 'unavailable', reason },
            peakResidentSetBytes: { availability: 'unavailable', reason }
        });
        return scope.assert.collect();
    })
]);
