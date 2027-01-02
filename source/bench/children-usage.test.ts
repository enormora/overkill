import { suite, table, test } from '@overkill-dev/test';
import { decodeChildrenUsage, readHighWaterMark } from './children-usage.ts';

const usageBytes = 144;
const maximumResidentSetOffset = 32;

function nativeUsage(maximumResidentSet: bigint): DataView {
    const view = new DataView(new ArrayBuffer(usageBytes));
    view.setBigInt64(0, 2n, true);
    view.setInt32(8, 300, true);
    view.setBigInt64(16, 1n, true);
    view.setInt32(24, 50, true);
    view.setBigInt64(maximumResidentSetOffset, maximumResidentSet, true);
    return view;
}

export const testNode = suite('children usage', [
    table({
        title: 'adds user and system time and converts the peak to bytes',
        cases: [
            { platform: 'darwin', peakResidentSetBytes: 4096 },
            { platform: 'linux', peakResidentSetBytes: 4_194_304 }
        ] as const,
        caseTitle(scenario) {
            return scenario.platform;
        },
        test(scope) {
            const { platform, peakResidentSetBytes } = scope.parameters;
            scope.assert.deepEqual(decodeChildrenUsage(nativeUsage(4096n), platform), {
                cpuMicroseconds: 3_000_350,
                peakResidentSetBytes
            });
            return scope.assert.collect();
        }
    }),
    test('reads the high-water mark of the current program', function (scope) {
        const status = 'Name:\tnode\nVmPeak:\t  900 kB\nVmHWM:\t   64 kB\nVmRSS:\t   32 kB\n';
        scope.assert.equal(readHighWaterMark(status), 65_536);
        return scope.assert.collect();
    }),
    test('rejects a status without a high-water mark', function (scope) {
        scope.assert.throws(function () {
            readHighWaterMark('Name:\tnode\n');
        }, { message: 'Linux reported no VmHWM for the command launcher.' });
        return scope.assert.collect();
    })
]);
