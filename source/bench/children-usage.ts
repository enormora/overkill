// eslint-disable-next-line node/no-unsupported-features/node-builtins -- Types only, the module is loaded when it is needed.
import type { dlopen } from 'node:ffi';
import { readFileSync } from 'node:fs';
import { endianness } from 'node:os';
import { bytesPerBinaryKilobyte, microsecondsPerSecond } from './measurement-units.ts';

export type ChildrenUsage = { readonly cpuMicroseconds: number; readonly peakResidentSetBytes: number; };
export type AvailableChildrenUsage = {
    readonly availability: 'available';
    readonly children: () => ChildrenUsage;
    readonly launcherPeakBytes: () => number;
};
export type UnavailableChildrenUsage = { readonly availability: 'unavailable'; readonly reason: string; };

const finishedChildren = -1;
const usageBytes = 144;
const userTimeOffset = 0;
const systemTimeOffset = 16;
const maximumResidentSetOffset = 32;
const subsecondOffset = 8;
const littleEndian = endianness() === 'LE';

function elapsedMicroseconds(usage: DataView, offset: number): number {
    const seconds = Number(usage.getBigInt64(offset, littleEndian));
    return seconds * microsecondsPerSecond + usage.getInt32(offset + subsecondOffset, littleEndian);
}

export function decodeChildrenUsage(usage: DataView, platform: string): ChildrenUsage {
    const maximumResidentSet = Number(usage.getBigInt64(maximumResidentSetOffset, littleEndian));
    return {
        cpuMicroseconds: elapsedMicroseconds(usage, userTimeOffset) + elapsedMicroseconds(usage, systemTimeOffset),
        peakResidentSetBytes: platform === 'linux' ? maximumResidentSet * bytesPerBinaryKilobyte : maximumResidentSet
    };
}

export function readHighWaterMark(status: string): number {
    const kilobytes = /^VmHWM:\s+(?<kilobytes>\d+) kB$/mu.exec(status)?.groups?.kilobytes;
    if (kilobytes === undefined) {
        throw new Error('Linux reported no VmHWM for the command launcher.');
    }
    return Number(kilobytes) * bytesPerBinaryKilobyte;
}

function inheritedPeakBytes(): number {
    if (process.platform !== 'linux') {
        return 0;
    }
    // eslint-disable-next-line node/no-sync -- The peak must be read at the launch, before the launcher grows.
    return readHighWaterMark(readFileSync('/proc/self/status', 'utf8'));
}

function connectChildrenUsage(openLibrary: typeof dlopen): AvailableChildrenUsage {
    const { functions } = openLibrary(null, {
        getrusage: { arguments: [ 'int32', 'pointer' ], return: 'int32' }
    });
    return {
        availability: 'available',
        children() {
            const usage = new DataView(new ArrayBuffer(usageBytes));
            if (functions.getrusage(finishedChildren, usage) !== 0) {
                throw new Error('The operating system rejected the usage request.');
            }
            return decodeChildrenUsage(usage, process.platform);
        },
        launcherPeakBytes: inheritedPeakBytes
    };
}

export async function openChildrenUsage(): Promise<AvailableChildrenUsage | UnavailableChildrenUsage> {
    try {
        const ffi = await import('node:ffi');
        const access = connectChildrenUsage(ffi.dlopen);
        access.children();
        access.launcherPeakBytes();
        return access;
    } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : String(error);
        return { availability: 'unavailable', reason: `The operating system usage is not accessible: ${reason}` };
    }
}
