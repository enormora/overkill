import type { API } from 'typescript-compiler/async';
import type { InstalledCompiler } from './installed-compiler.ts';
import type { ProjectInputObservation } from './frozen-inputs.ts';

export function openCompiler(compiler: InstalledCompiler, cwd: string, observation: ProjectInputObservation): API {
    const timingDirectory = process.env.TS_API_TIMING_DIR;
    delete process.env.TS_API_TIMING_DIR;
    try {
        return new compiler.native.API({ cwd, fs: observation.fs, runExternalCode: false });
    } finally {
        if (timingDirectory !== undefined) {
            process.env.TS_API_TIMING_DIR = timingDirectory;
        }
    }
}

const permissionAuditOptions = new Set([ '', '--permission-audit', '--allow-inspector' ]);

export function hasCompilerModuleOverrides(): boolean {
    const options = (process.env.NODE_OPTIONS ?? '').trim().split(/\s+/u);
    return options.some(function changesModules(option) {
        return !permissionAuditOptions.has(option);
    }) || process.execArgv.some(function preloads(argument) {
        return /^(?:--(?:import|require|(?:experimental-)?loader)(?:=|$)|-r)/u.test(argument);
    });
}
