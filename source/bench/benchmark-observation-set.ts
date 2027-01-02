import type { BenchmarkMetricSummary } from '../engine/benchmark-result.ts';
import type { MetricReading } from '../engine/benchmark-metrics.ts';
import { CaseRunnerError } from '../engine/run-result.ts';
import {
    createMetricObservations,
    normalizeBenchmarkMetrics,
    observationSummary,
    type MetricObservations
} from './benchmark-observations.ts';
import { isMeasuredReading } from './measurement-attribution.ts';
import { unavailableMetric } from './metric-reading.ts';

type ObservedMetrics = ReadonlyMap<string, MetricObservations>;
type NormalizedMetrics = Readonly<Record<string, MetricReading>>;
export type ObservationSet = {
    readonly metrics: () => ObservedMetrics;
    readonly commit: (returned: unknown) => void;
};

function observeMetrics(names: Iterable<string>): ObservedMetrics {
    return new Map(Array.from(new Set(names), function metric(name) {
        return [ name, createMetricObservations() ];
    }));
}

function validateReturnedNames(declared: ObservedMetrics, normalized: NormalizedMetrics): void {
    for (const name of declared.keys()) {
        if (!Object.hasOwn(normalized, name)) {
            const returned = Object.keys(normalized).join(', ');
            throw new TypeError(`Metric ${name} was not returned by run. Returned metrics: ${returned}.`);
        }
    }
}

function returnsMeasuredReading(returned: unknown, name: string): boolean {
    return typeof returned === 'object' && returned !== null && isMeasuredReading(Reflect.get(returned, name));
}

function withAutomaticDiagnostics(
    declared: ObservedMetrics,
    returned: unknown,
    normalized: NormalizedMetrics
): ObservedMetrics {
    const undeclared = Object.keys(normalized).filter(function isUndeclared(name) {
        return !declared.has(name);
    });
    const authored = undeclared.find(function isAuthored(name) {
        return !returnsMeasuredReading(returned, name);
    });
    if (authored !== undefined) {
        throw new TypeError(`Returned metric ${authored} requires a budget or an entry in diagnosticMetrics.`);
    }
    return new Map([ ...declared, ...observeMetrics(undeclared) ]);
}

function validateKnownNames(observed: ObservedMetrics, normalized: NormalizedMetrics): void {
    for (const name of Object.keys(normalized)) {
        if (!observed.has(name)) {
            throw new TypeError(`Returned metric ${name} was not returned by the first sample.`);
        }
    }
}

function appendReadings(observed: ObservedMetrics, normalized: NormalizedMetrics): void {
    const readings = Array.from(observed, function reading([ name, metric ]) {
        const value = normalized[name] ??
            unavailableMetric('Metric was not returned by run.', {
                collector: 'measure-return',
                scope: 'custom',
                unit: 'number'
            });
        metric.validate(value);
        return [ metric, value ] as const;
    });
    for (const [ metric, reading ] of readings) {
        metric.append(reading);
    }
}

export function createObservationSet(names: Iterable<string>): ObservationSet {
    const declared = observeMetrics(names);
    let established: ObservedMetrics | null = null;
    function observedBy(returned: unknown, normalized: NormalizedMetrics): ObservedMetrics {
        if (established !== null) {
            validateKnownNames(established, normalized);
            return established;
        }
        validateReturnedNames(declared, normalized);
        return withAutomaticDiagnostics(declared, returned, normalized);
    }
    return {
        metrics() {
            return established ?? declared;
        },
        commit(returned) {
            try {
                const normalized = normalizeBenchmarkMetrics(returned);
                const observed = observedBy(returned, normalized);
                appendReadings(observed, normalized);
                established = observed;
            } catch (error: unknown) {
                throw new CaseRunnerError('Benchmark returned invalid measurement data.', {
                    subtype: 'measurement',
                    cause: error
                });
            }
        }
    };
}

export function summarizeObservations(
    observations: ObservedMetrics
): Readonly<Record<string, BenchmarkMetricSummary>> {
    return Object.fromEntries(
        Array.from(observations).flatMap(function metricSummary([ name, metric ]) {
            return metric.readings().length === 0 ? [] : [ [ name, observationSummary(metric) ] ];
        })
    );
}
