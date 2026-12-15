import { suite, table, test } from '@overkill-dev/test';

import type { HostReading } from '../bench/benchmark-host-snapshot.ts';
import { hostProcessMetrics, type ProcessWindow } from './benchmark-host-process.ts';
import { unavailableHostReading } from './benchmark-host-reading.ts';

function sampleReading<Value>(value: Value, unit: string): HostReading<Value> {
    return { availability: 'available', source: 'fixture', scope: 'process', unit, value };
}

function sampleProcessWindow(sample: number): ProcessWindow {
    return {
        activeResourceCount: sampleReading(0, 'count'),
        cpu: sampleReading({ user: sample, system: sample * 2 }, 'microseconds'),
        memory: sampleReading({ rss: sample, heapUsed: 0, heapTotal: 0, external: 0, arrayBuffers: 0 }, 'bytes'),
        resources: sampleReading({
            fsRead: sample * 3,
            fsWrite: 0,
            involuntaryContextSwitches: 0,
            ipcReceived: 0,
            ipcSent: 0,
            majorPageFault: 0,
            maxRSS: sample * 4,
            minorPageFault: 0,
            sharedMemorySize: 0,
            signalsCount: 0,
            swappedOut: 0,
            systemCPUTime: 0,
            unsharedDataSize: 0,
            unsharedStackSize: 0,
            userCPUTime: 0,
            voluntaryContextSwitches: 0
        }, 'count')
    };
}

function markReadingDenied(reason: string): HostReading<never> {
    return unavailableHostReading('fixture', 'process', 'count', reason);
}

export const testNode = suite('benchmark process metrics', [
    table({
        title: 'records process values with provenance',
        cases: [
            {
                name: 'processCpuUserMicroseconds',
                value: 10,
                unit: 'microseconds',
                source: 'process.cpuUsage() delta'
            },
            {
                name: 'processCpuSystemMicroseconds',
                value: 20,
                unit: 'microseconds',
                source: 'process.cpuUsage() delta'
            },
            {
                name: 'processCpuTotalMicroseconds',
                value: 30,
                unit: 'microseconds',
                source: 'process.cpuUsage() delta'
            },
            { name: 'residentSetBytesDelta', value: 10, unit: 'bytes', source: 'process.memoryUsage() delta' },
            { name: 'fsReadDelta', value: 30, unit: 'count', source: 'process.resourceUsage() delta' },
            {
                name: 'processMaximumResidentSetBytes',
                value: 81_920,
                unit: 'bytes',
                source: 'process.resourceUsage().maxRSS'
            }
        ],
        caseTitle(metric) {
            return metric.name;
        },
        test(scope) {
            const require: typeof scope.require = scope.require;
            const { name, ...expected } = scope.parameters;
            const metrics = hostProcessMetrics(sampleProcessWindow(10), sampleProcessWindow(20), 'linux');
            const reading = metrics[name];
            require.defined(reading);
            scope.assert.partialDeepEqual(reading, { ...expected, availability: 'available', scope: 'process' });
            return scope.assert.collect();
        }
    }),
    test('marks unsupported Windows counters unavailable', function (scope) {
        const metrics = hostProcessMetrics(sampleProcessWindow(10), sampleProcessWindow(20), 'win32');
        scope.assert.partialDeepEqual(metrics, {
            majorPageFaultDelta: { availability: 'unavailable', reason: 'Counter unavailable on this platform.' },
            voluntaryContextSwitchesDelta: { availability: 'unavailable' },
            involuntaryContextSwitchesDelta: { availability: 'unavailable' },
            fsReadDelta: { availability: 'available' }
        });
        return scope.assert.collect();
    }),
    test('propagates unavailable process readings', function (scope) {
        const metrics = hostProcessMetrics(sampleProcessWindow(10), {
            cpu: markReadingDenied('cpu denied'),
            memory: markReadingDenied('memory denied'),
            resources: markReadingDenied('resources denied'),
            activeResourceCount: markReadingDenied('resources denied')
        }, 'linux');
        scope.assert.partialDeepEqual(metrics, {
            processCpuTotalMicroseconds: { availability: 'unavailable', reason: 'cpu denied' },
            heapUsedBytes: { availability: 'unavailable', reason: 'memory denied', scope: 'thread' },
            fsWriteDelta: { availability: 'unavailable', reason: 'resources denied' },
            activeResourceCountDelta: { availability: 'unavailable' }
        });
        return scope.assert.collect();
    })
]);
