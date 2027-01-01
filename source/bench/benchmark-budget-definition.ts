import { z } from 'zod/v4';
import type { BenchmarkBudgetDefinition, BudgetStatistic } from '../engine/benchmark-result.ts';
import type { CalibrationResource } from './calibration-definition.ts';

type OwnUnitThresholds = {
    readonly maximum: { readonly maximum: number; };
    readonly minimum: { readonly minimum: number; };
    readonly range: { readonly minimum: number; readonly maximum: number; };
};
type RatioThresholds = {
    readonly maximum: { readonly maximumRatio: number; };
    readonly minimum: { readonly minimumRatio: number; };
    readonly range: { readonly minimumRatio: number; readonly maximumRatio: number; };
};
type OwnUnitThreshold = OwnUnitThresholds[keyof OwnUnitThresholds] & {
    readonly maximumRatio?: never;
    readonly minimumRatio?: never;
    readonly relativeTo?: never;
};
type RatioThreshold = RatioThresholds[keyof RatioThresholds] & {
    readonly maximum?: never;
    readonly minimum?: never;
    readonly relativeTo: CalibrationResource;
};
export type BudgetThreshold = OwnUnitThreshold | RatioThreshold;
export type MetricBudget = BudgetThreshold | BudgetThreshold & { readonly statistic: BudgetStatistic; };

type BudgetInput = Readonly<Record<string, unknown>>;
type BudgetLimits = {
    readonly minimum: unknown;
    readonly maximum: unknown;
    readonly relativeTo: BenchmarkBudgetDefinition['relativeTo'];
};

const budgetFields: ReadonlySet<string> = new Set([
    'maximum',
    'maximumRatio',
    'minimum',
    'minimumRatio',
    'relativeTo',
    'statistic'
]);
const rangeSchema = z.strictObject({ minimum: z.number(), maximum: z.number() }).refine(function orderedRange(range) {
    return range.minimum <= range.maximum && Number.isFinite(range.maximum - range.minimum);
});
const statisticSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('quantile'), probability: z.number().gt(0).lt(1) }),
    z.strictObject({ kind: z.literal('mean'), range: rangeSchema }),
    z.strictObject({ kind: z.literal('observed-minimum') }),
    z.strictObject({ kind: z.literal('observed-maximum') })
]);
const budgetSchema = z
    .strictObject({
        metric: z.string().min(1),
        minimum: z.number().nullable(),
        maximum: z.number().nullable(),
        statistic: statisticSchema
    })
    .refine(function hasThreshold(budget) {
        return budget.minimum !== null || budget.maximum !== null;
    })
    .refine(function orderedThresholds(budget) {
        return budget.minimum === null || budget.maximum === null || budget.minimum <= budget.maximum;
    });
const calibrationResourceSchema = z.custom<CalibrationResource>(function calibrationResource(value) {
    return typeof value === 'object' && value !== null && Object.hasOwn(value, 'calibration');
});

function immutableStatistic(statistic: BudgetStatistic): BudgetStatistic {
    return Object.freeze(
        statistic.kind === 'mean' ? { ...statistic, range: Object.freeze(statistic.range) } : statistic
    );
}

function declares(input: BudgetInput, ...fields: readonly string[]): boolean {
    return fields.some(function declared(field) {
        return input[field] !== undefined;
    });
}

function validateRatios(metric: string, input: BudgetInput): void {
    const ratios = [ input.minimumRatio, input.maximumRatio ].filter(function declaredRatio(ratio) {
        return ratio !== undefined;
    });
    if (!z.array(z.number().positive()).safeParse(ratios).success) {
        throw new TypeError(`Ratio limits for ${metric} require positive finite numbers.`);
    }
}

function ratioLimits(metric: string, input: BudgetInput): BudgetLimits {
    if (declares(input, 'maximum', 'minimum') || !declares(input, 'maximumRatio', 'minimumRatio')) {
        throw new TypeError(
            `Limits for ${metric} with relativeTo require maximumRatio or minimumRatio instead of maximum or minimum.`
        );
    }
    validateRatios(metric, input);
    const resource = calibrationResourceSchema.safeParse(input.relativeTo);
    if (!resource.success) {
        throw new TypeError(`Limits for ${metric} require a calibration resource in relativeTo.`);
    }
    return { minimum: input.minimumRatio, maximum: input.maximumRatio, relativeTo: resource.data.calibration };
}

function budgetLimits(metric: string, input: BudgetInput): BudgetLimits {
    if (declares(input, 'relativeTo')) {
        return ratioLimits(metric, input);
    }
    if (declares(input, 'maximumRatio', 'minimumRatio')) {
        throw new TypeError(`Limits for ${metric} with maximumRatio or minimumRatio require relativeTo.`);
    }
    return { minimum: input.minimum, maximum: input.maximum, relativeTo: null };
}

export function normalizeMetricBudget(metric: string, budget: MetricBudget): BenchmarkBudgetDefinition {
    const input = z.record(z.string(), z.unknown()).parse(budget);
    const unknownField = Object.keys(input).find(function isUnknown(name) {
        return !budgetFields.has(name);
    });
    if (unknownField !== undefined) {
        throw new TypeError(`Unknown budget field ${unknownField} for ${metric}.`);
    }
    const limits = budgetLimits(metric, input);
    const normalized = budgetSchema.parse({
        metric,
        minimum: limits.minimum ?? null,
        maximum: limits.maximum ?? null,
        statistic: input.statistic ?? { kind: 'quantile', probability: 0.5 }
    });
    return Object.freeze({
        ...normalized,
        statistic: immutableStatistic(normalized.statistic),
        relativeTo: limits.relativeTo
    });
}
