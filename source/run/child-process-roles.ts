import { extname } from 'node:path';

const childRoleArgumentPrefix = '--overkill-child-role=';

const executableExtension = extname(import.meta.filename);
const childProcessEntryPoint = new URL(`./child-process.entry-point${executableExtension}`, import.meta.url);

export const childProcessEntryPointUrl = childProcessEntryPoint.href;
export const supervisedChildRole = 'supervised';
export const benchmarkCalibrationRole = 'benchmark-calibration';
export const workerPoolHostRole = 'worker-pool-host';

export function childRole(childArguments: readonly string[]): string | null {
    const argument = childArguments.find(function isChildRoleArgument(value) {
        return value.startsWith(childRoleArgumentPrefix);
    });

    return argument === undefined ? null : argument.slice(childRoleArgumentPrefix.length);
}

export function childRoleArgument(role: string): string {
    return `${childRoleArgumentPrefix}${role}`;
}
