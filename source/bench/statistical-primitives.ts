import { mean, median, quantileSorted, sampleVariance } from 'simple-statistics';

function requireFiniteStatistic(name: string, value: number): number {
    if (!Number.isFinite(value)) {
        throw new TypeError(`Statistic ${name} did not produce a finite value.`);
    }
    return value;
}

function scaledStatistic(
    name: string,
    values: readonly number[],
    statistic: (values: readonly number[]) => number
): number {
    const scale = values.reduce(function maximumMagnitude(previous, value) {
        return Math.max(previous, Math.abs(value));
    }, 0);
    if (scale === 0) {
        return 0;
    }
    const normalized = values.map(function normalize(value) {
        return value / scale;
    });
    return requireFiniteStatistic(name, statistic(normalized)) * scale;
}

export function observationMean(values: readonly number[]): number {
    return scaledStatistic('mean', values, mean);
}
export function observationMedian(values: readonly number[]): number {
    return scaledStatistic('median', values, median);
}
export function observationQuantile(sorted: readonly number[], probability: number): number {
    return scaledStatistic('quantileSorted', sorted, function selectQuantile(values) {
        return quantileSorted(values, probability);
    });
}
export function observationVariance(values: readonly number[]): number {
    return requireFiniteStatistic('sampleVariance', sampleVariance(values));
}
