import { arch, platform } from 'node:os';
import { z } from 'zod/v4';

const referenceVersion = 4;
export const referenceSampleCount = 3;
const decimalBase = 10;
const thresholdDigits = 2;
const hostSchema = z.strictObject({
    platform: z.string(),
    architecture: z.string(),
    node: z.string()
});

function performanceHost(): z.infer<typeof hostSchema> {
    return {
        platform: platform(),
        architecture: arch(),
        node: process.version
    };
}

const metric = z.object({
    count: z.number(),
    maximum: z.number().nonnegative().nullable()
});
const budget = z.object({
    metric: z.string(),
    decision: z.enum([ 'pass', 'fail', 'undecided', 'unavailable' ]),
    precise: z.boolean(),
    interval: z.object({ lower: z.number().nullable(), upper: z.number().nullable() }),
    minimum: z.number().nullable().default(null),
    maximum: z.number().nullable()
});
const benchmark = z.object({
    workload: z.object({ name: z.string() }),
    status: z.literal('complete'),
    samples: z.number().int().positive(),
    metrics: z.record(z.string(), metric),
    budgets: z.array(budget).min(1)
});

const entriesSchema = z.array(
    z.object({ title: z.string().default(''), benchmark: benchmark.nullable(), verdict: z.string() })
);
const evidenceSchema = z.object({
    entries: entriesSchema,
    errors: z.array(z.string()),
    status: z.string()
});

const thresholdsSchema = z.record(z.string(), z.record(z.string(), z.number().nonnegative()).readonly()).readonly();
type PerformanceThresholds = z.infer<typeof thresholdsSchema>;

const referenceSchema = z.strictObject({
    version: z.literal(referenceVersion),
    host: hostSchema,
    samples: z.number().int().positive(),
    thresholds: thresholdsSchema
});

export function readReference(input: unknown): PerformanceThresholds {
    return referenceSchema.parse(input).thresholds;
}

type Evidence = Readonly<z.infer<typeof evidenceSchema>>;
type BenchmarkResult = Readonly<z.infer<typeof benchmark>>;
type Budget = Readonly<z.infer<typeof budget>>;

type PerformanceInventory = {
    readonly caseIds: readonly string[];
    readonly samples: number;
    readonly fixedCases: ReadonlyMap<string, number | null>;
};

function completedResult(
    entry: Readonly<Evidence['entries'][number]>,
    samples: number | null
): BenchmarkResult {
    const result = entry.benchmark;
    if (result === null || entry.verdict !== 'pass' || samples !== null && result.samples !== samples) {
        throw new Error(`Incomplete benchmark evidence: ${JSON.stringify(entry)}`);
    }
    return result;
}

function metricCeiling(result: BenchmarkResult, item: Budget): number {
    const summary = result.metrics[item.metric];
    const maximum = item.interval.upper;
    if (maximum === null || summary?.count !== result.samples || summary.maximum === null) {
        throw new Error(`Incomplete metric ${result.workload.name}/${item.metric}`);
    }
    return maximum;
}

function includesLowerBound(interval: Readonly<Budget['interval']>, minimum: number | null): boolean {
    return minimum === null || interval.lower !== null && interval.lower >= minimum;
}

function includesUpperBound(interval: Readonly<Budget['interval']>, maximum: number | null): boolean {
    return maximum === null || interval.upper !== null && interval.upper <= maximum;
}

function budgetBoundsPass(item: Budget): boolean {
    const hasBound = item.maximum !== null || item.minimum !== null;
    return hasBound && includesLowerBound(item.interval, item.minimum) &&
        includesUpperBound(item.interval, item.maximum);
}

function verifyBudget(id: string, item: Budget): void {
    if (!item.precise || item.decision !== 'pass' || !budgetBoundsPass(item)) {
        throw new Error(`Budget unproven for ${id}/${item.metric}: ${JSON.stringify(item)}`);
    }
}

function verifyInventory(evidence: Evidence, missing: ReadonlySet<string>): void {
    if (evidence.status !== 'passed' || evidence.errors.length > 0 || missing.size > 0) {
        throw new Error(
            `Benchmark inventory failed: ${JSON.stringify({ errors: evidence.errors, missing: Array.from(missing) })}`
        );
    }
}

function roundedCeiling(value: number): number {
    if (value === 0) {
        return 0;
    }
    const magnitude = Math.floor(Math.log10(value));
    const step = decimalBase ** (magnitude + 1 - thresholdDigits);
    return Number((Math.ceil(value / step) * step).toPrecision(thresholdDigits));
}

function readThresholds(result: BenchmarkResult, verify: boolean): Readonly<Record<string, number>> {
    return Object.fromEntries(result.budgets.map(function readBudget(item) {
        if (verify) {
            verifyBudget(result.workload.name, item);
        }
        const ceiling = metricCeiling(result, item);
        return [ item.metric, verify ? ceiling : roundedCeiling(ceiling) ] as const;
    }));
}

export function mutationWorkloadId(title: string, workload: string): string {
    return JSON.stringify([ title, workload ]);
}

function verifyFixedBudgets(result: BenchmarkResult): void {
    for (const item of result.budgets) {
        verifyBudget(result.workload.name, item);
        const summary = result.metrics[item.metric];
        if (summary?.count !== result.samples || summary.maximum === null) {
            throw new Error(`Incomplete metric ${result.workload.name}/${item.metric}`);
        }
    }
}

function workloadEvidenceId(
    entry: Readonly<Evidence['entries'][number]>,
    fixedCases: PerformanceInventory['fixedCases']
): string {
    const workload = entry.benchmark?.workload.name ?? '';
    const qualified = mutationWorkloadId(entry.title, workload);
    return fixedCases.has(qualified) ? qualified : workload;
}

function thresholdsFor(
    input: unknown,
    inventory: PerformanceInventory,
    compare: boolean
): PerformanceThresholds {
    const evidence = evidenceSchema.parse(input);
    const pending = new Set([ ...inventory.caseIds, ...inventory.fixedCases.keys() ]);
    const thresholds = evidence.entries.flatMap(function readWorkload(entry) {
        const id = workloadEvidenceId(entry, inventory.fixedCases);
        const requestedSamples = inventory.fixedCases.get(id);
        if (!pending.delete(id)) {
            throw new Error(`Unexpected or duplicate benchmark case ${id}`);
        }
        const result = completedResult(entry, requestedSamples === undefined ? inventory.samples : requestedSamples);
        if (requestedSamples !== undefined) {
            verifyFixedBudgets(result);
            return [];
        }
        return [ [ id, readThresholds(result, compare) ] as const ];
    });
    verifyInventory(evidence, pending);
    return Object.fromEntries(thresholds);
}

export function captureReference(
    input: unknown,
    inventory: PerformanceInventory
): z.infer<typeof referenceSchema> {
    return {
        version: referenceVersion,
        host: performanceHost(),
        samples: inventory.samples,
        thresholds: thresholdsFor(input, inventory, false)
    };
}

export function verifyPerformance(input: unknown, inventory: PerformanceInventory): void {
    thresholdsFor(input, inventory, true);
}

const maximumTstycheRatio = 0.95;

const pairedMetric = z.object({ count: z.number(), median: z.number().nonnegative() });
const pairedMetrics = z.object({ wallMicroseconds: pairedMetric, tstycheWallMicroseconds: pairedMetric });
const pairedResult = z.object({ workload: z.object({ name: z.string() }), metrics: pairedMetrics });
const pairedEntry = z.object({ benchmark: pairedResult });
const pairedEvidence = z.object({ entries: z.array(pairedEntry) });

export function verifyTstycheComparison(input: unknown, inventory: PerformanceInventory): void {
    thresholdsFor(input, inventory, false);
    const evidence = pairedEvidence.parse(input);
    const failures = evidence.entries.filter(function missesTarget(entry) {
        const { wallMicroseconds: wall, tstycheWallMicroseconds: tstyche } = entry.benchmark.metrics;
        return tstyche.count !== inventory.samples || wall.median > maximumTstycheRatio * tstyche.median;
    });
    if (failures.length > 0) {
        const summaries = failures.map(function describe({ benchmark: result }) {
            const { wallMicroseconds: wall, tstycheWallMicroseconds: tstyche } = result.metrics;
            return `${result.workload.name} (Overkill ${wall.median}, TSTyche ${tstyche.median})`;
        });
        throw new Error(`Expected each workload to beat TSTyche by 5%. Median microseconds: ${summaries.join(', ')}.`);
    }
}
