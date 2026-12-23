import { parseArgs } from 'node:util';
import type { DiagnosticVolume } from '../engine/diagnostic-volume.ts';
import { debugRequestArguments, parseDebugRequest } from './run-debug.ts';
import { invalidRequest } from './run-errors.ts';
import type { RunDebugRequest } from './run-types.ts';

const unboundedDiagnosticsOption = 'unbounded-diagnostics';

type ReplayOptions = {
    readonly debug: RunDebugRequest;
    readonly diagnosticVolume: DiagnosticVolume | null;
};
type ReplayArguments = ReplayOptions & { readonly operands: readonly string[]; };
type ReplayFlags = {
    readonly debug: boolean;
    readonly debugScope: readonly string[];
    readonly unboundedDiagnostics: boolean;
};

function readReplayArguments(args: readonly string[]): ReplayArguments {
    const { positionals, values } = parseArgs({
        args: Array.from(args),
        allowPositionals: true,
        options: {
            debug: { type: 'boolean' },
            'debug-scope': { type: 'string', multiple: true },
            [unboundedDiagnosticsOption]: { type: 'boolean' }
        }
    });
    return {
        debug: parseDebugRequest(values.debug ?? false, values['debug-scope'] ?? []),
        diagnosticVolume: values[unboundedDiagnosticsOption] === true ? 'unbounded' : null,
        operands: positionals
    };
}

export function parseReplayArguments(args: readonly string[]): ReplayArguments {
    try {
        return readReplayArguments(args);
    } catch (error: unknown) {
        return invalidRequest(error instanceof Error ? error.message : String(error));
    }
}

export function replayOptionArguments(options: ReplayOptions): readonly string[] {
    return [
        ...debugRequestArguments(options.debug),
        ...options.diagnosticVolume === 'unbounded' ? [ `--${unboundedDiagnosticsOption}` ] : []
    ];
}

export function encodeReplayOptions(flags: ReplayFlags): readonly string[] {
    return replayOptionArguments({
        debug: parseDebugRequest(flags.debug, flags.debugScope),
        diagnosticVolume: flags.unboundedDiagnostics ? 'unbounded' : null
    });
}
