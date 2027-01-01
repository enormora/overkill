import { canonicalIdentityJson } from '../canonical-identity.ts';
import { readMeasurementTarget } from './measurement-target.ts';
import type { MetricDeclaration } from './measurement-types.ts';
import type { BenchmarkMeasurement } from './measurement-definition.ts';
import type { MetricNormalization } from './calibration-definition.ts';
import type { MetricBudget } from './benchmark-budget-definition.ts';
import { processCpuCollector, threadCpuCollector } from './native-metric-collectors.ts';
import { cpuCalibration } from './cpu-calibration.ts';

export type CalibrationRules = Readonly<Record<string, MetricNormalization>>;
type AuthoredLimits = Readonly<Record<string, MetricBudget | readonly MetricBudget[]>>;
type RatioReference = {
    readonly metric: string;
    readonly calibration: MetricNormalization['calibration'];
};
type CalibratedDefinition = {
    readonly measurement: BenchmarkMeasurement;
    readonly metrics: ReadonlySet<string>;
    readonly limits: readonly AuthoredLimits[];
};

const throughputMetric = 'operationsPerSecond';
const timingMetrics = [ 'durationMicroseconds', throughputMetric ];
const cpuMetrics = [ processCpuCollector(), threadCpuCollector() ].flatMap(function cpuDeclarations(collector) {
    return collector.metrics;
});
function nativeCollectorMetrics(measurement: BenchmarkMeasurement): readonly MetricDeclaration[] {
    if (measurement.mode === 'process') {
        return cpuMetrics.filter(function processMetric(metric) {
            return metric.scope === 'process';
        });
    }
    if (measurement.mode === 'module') {
        return [];
    }
    return measurement.collectors.flatMap(function collectorMetrics(collector) {
        return collector.metrics;
    });
}
function calibrationRule(metric: string, calibration: MetricNormalization['calibration']): MetricNormalization {
    return { calibration, scaling: metric === throughputMetric ? 'inverse' : 'proportional' };
}

function isKnownCpuMetric(metric: MetricDeclaration): boolean {
    return cpuMetrics.some(function sameDeclaration(candidate) {
        return canonicalIdentityJson(candidate) === canonicalIdentityJson(metric);
    });
}

function processorBoundMetrics(measurement: BenchmarkMeasurement): readonly string[] {
    if (readMeasurementTarget(measurement)?.normalization === 'raw') {
        return [];
    }
    const nativeMetrics = nativeCollectorMetrics(measurement).filter(isKnownCpuMetric).map(function name(metric) {
        return metric.name;
    });
    return [ ...timingMetrics, ...nativeMetrics ];
}

function ratioReferences(limits: readonly AuthoredLimits[]): readonly RatioReference[] {
    return limits.flatMap(Object.entries<AuthoredLimits[string]>).flatMap(function metricReferences(entry) {
        const [ metric, limit ] = entry;
        const budgets: readonly MetricBudget[] = [ limit ].flat();
        return budgets.flatMap(function ratioReference(budget) {
            return budget.relativeTo === undefined ? [] : { metric, calibration: budget.relativeTo };
        });
    });
}

function ratioRules(limits: readonly AuthoredLimits[]): ReadonlyMap<string, MetricNormalization> {
    const rules = new Map<string, MetricNormalization>();
    for (const { metric, calibration } of ratioReferences(limits)) {
        const previous = rules.get(metric);
        if (previous !== undefined && previous.calibration !== calibration) {
            throw new TypeError(`Ratio limits for ${metric} require the same calibration resource.`);
        }
        rules.set(metric, calibrationRule(metric, calibration));
    }
    return rules;
}

export function resolveCalibrationRules(definition: CalibratedDefinition): CalibrationRules {
    const processorBound = processorBoundMetrics(definition.measurement).filter(function isDeclared(metric) {
        return definition.metrics.has(metric);
    });
    return Object.freeze(Object.fromEntries([
        ...processorBound.map(function processorRule(metric) {
            return [ metric, calibrationRule(metric, cpuCalibration()) ] as const;
        }),
        ...ratioRules(definition.limits)
    ]));
}
