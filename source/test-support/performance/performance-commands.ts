import {
    availableMetric,
    type MeasuredProcess,
    type MetricReading,
    type ProcessMarker,
    type ProcessSample
} from '@overkill-dev/test/bench';
import { z } from 'zod/v4';
import type { PerformanceCase } from '../../benchmarks/performance-cases.ts';
import { checkoutCli } from './performance-project.ts';

const runtimeFailureExitCode = 2;
const argumentFailureExitCode = 3;
const expectedExitCodes = [ 0, 1, runtimeFailureExitCode, argumentFailureExitCode ] as const;
export const cliNodeArguments = [ '--permission-audit', '--allow-inspector', '--disable-warning=PERM0004' ];

export async function command(
    sample: ProcessSample,
    args: readonly [string, ...string[]],
    cwd: string,
    env: Readonly<Record<string, string>>
): Promise<MeasuredProcess> {
    return sample.process({
        command: args,
        cwd,
        env,
        io: { kind: 'pipes' },
        completion: { kind: 'exit', readiness: null, steps: [], expectedExitCodes }
    });
}

export function commandOutput(
    result: MeasuredProcess,
    expectedCode: number
): Extract<MeasuredProcess['value']['output'], { readonly kind: 'pipes'; }> {
    const { output } = result.value;
    if (output.kind !== 'pipes' || output.stdout.truncated || output.stderr.truncated) {
        throw new Error('Incomplete command output');
    }
    const { completion } = result.value;
    if (completion.kind !== 'exit' || completion.code !== expectedCode) {
        throw new Error(
            `Unexpected command completion ${JSON.stringify(completion)}: ${output.stdout.text}\n${output.stderr.text}`
        );
    }
    return output;
}

const usageSchema = z.object({
    userMicroseconds: z.number().int().nonnegative(),
    systemMicroseconds: z.number().int().nonnegative(),
    peakResidentBytes: z.number().int().nonnegative(),
    sampledResidentBytes: z.number().int().nonnegative()
});

export function readUsage(stderr: string): z.output<typeof usageSchema> {
    const marker = 'overkill-command-usage ';
    const lines = stderr.split('\n').filter(function (line) {
        return line.startsWith(marker);
    });
    if (lines.length !== 1) {
        throw new Error(`Expected one command usage record. Received ${stderr}`);
    }
    return usageSchema.parse(JSON.parse(lines[0]?.slice(marker.length) ?? ''));
}

export function reading(value: number, unit: 'bytes' | 'microseconds', collector: string): MetricReading {
    return availableMetric(value, { collector, scope: 'custom', unit });
}

const cliCommands: Readonly<Record<string, readonly string[]>> = {
    'run-coverage': [ 'run', '--coverage' ],
    'run-timings': [ 'run', '--timings' ],
    'list-filtered': [ 'list', '--title', 'case 0' ],
    'list-with-locations': [ 'list', '--with-locations' ],
    list: [ 'list' ]
};

function cliCommand(spec: PerformanceCase): readonly string[] {
    return cliCommands[spec.workload] ?? (spec.family === 'benchmark' ? [ 'bench', 'run' ] : [ 'run' ]);
}

type CommandText = { readonly stdout: { readonly text: string; }; readonly stderr: { readonly text: string; }; };

function verifyListingLocations(spec: PerformanceCase, cases: readonly string[]): void {
    if (
        spec.workload === 'list-with-locations' && cases.some(function lacksLocation(line) {
            return !/\.mjs:\d+:\d+\)$/u.test(line);
        })
    ) {
        throw new Error('List output omitted case locations');
    }
}

function verifyListing(spec: PerformanceCase, stdout: string): void {
    const filtered = spec.workload === 'list-filtered';
    const expectedCases = spec.files * spec.suitesPerFile * (filtered ? 1 : spec.casesPerSuite);
    const cases = stdout
        .split('\n')
        .map(function (line) {
            return line.trim();
        })
        .filter(function isListedCase(line) {
            return /^case \d+(?: \(.*\))?$/u.test(line);
        });
    if (
        cases.length !== expectedCases || filtered && cases.some(function differsFromFilter(line) {
            return line !== 'case 0';
        })
    ) {
        throw new Error(`Unexpected list output for ${spec.id}: ${stdout}`);
    }
    verifyListingLocations(spec, cases);
}

function validateReporterOutput(spec: PerformanceCase, stdout: string): void {
    const caseCount = spec.files * spec.suitesPerFile * spec.casesPerSuite;
    const lines = stdout.split('\n');
    const valid: Readonly<Record<string, () => boolean>> = {
        'report-quiet'() {
            return stdout === '';
        },
        'report-line'() {
            return lines
                .filter(function (line) {
                    return /\] case \d+ \(/u.test(line);
                })
                .length === caseCount;
        },
        'report-dot'() {
            return lines.includes('✔'.repeat(caseCount));
        },
        'report-brief'() {
            return lines.some(function (line) {
                return line.startsWith('done status=passed ');
            });
        },
        'report-line-failure'() {
            return /replace .*expected .*writer.*actual .*reader/u.test(stdout);
        },
        'report-github-failure'() {
            return lines.some(function (line) {
                return line.startsWith('::error ');
            });
        }
    };
    if (valid[spec.workload]?.() !== true) {
        throw new Error(`Unexpected reporter output for ${spec.id}: ${stdout}`);
    }
}

export function verifyCommandOutput(spec: PerformanceCase, output: CommandText): void {
    if (spec.workload.startsWith('list')) {
        verifyListing(spec, output.stdout.text);
        return;
    }
    const reporting = spec.workload.startsWith('report-');
    const evidence = reporting ? output.stderr.text : output.stdout.text;
    const completions = evidence.split('\n').filter(function isCompletion(line) {
        return line === 'overkill-work-complete';
    });
    if (completions.length !== 1) {
        throw new Error(`Missing workload validation for ${spec.id}: ${output.stdout.text}\n${output.stderr.text}`);
    }
    if (reporting) {
        validateReporterOutput(spec, output.stdout.text);
    }
}

export function cliArguments(spec: PerformanceCase): readonly string[] {
    return [
        ...cliNodeArguments,
        checkoutCli,
        ...cliCommand(spec),
        '--config',
        'consumer-config.mjs',
        '--profile',
        'measured',
        '--seed',
        '42',
        '--order',
        'lexical'
    ];
}

export function terminalMarker(text: string): Extract<ProcessMarker, { readonly stream: 'terminal'; }> {
    return { stream: 'terminal', text } as const;
}
