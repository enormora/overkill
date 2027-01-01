import { readMeasurementTarget, withMeasurementTarget } from './measurement-target.ts';
import { measurementStrategy, asyncMeasurementStrategy } from './measurement-strategy.ts';
import { processMeasurement } from './process-measurement.ts';
import { moduleMeasurement } from './module-measurement.ts';
import { measurementTimelinePolicy, timelineMeasurement } from './timeline-measurement.ts';
import type { BenchmarkMeasurement } from './measurement-definition.ts';

function plainMeasurement(measurement: BenchmarkMeasurement): BenchmarkMeasurement {
    if (measurement.mode === 'module') {
        return moduleMeasurement();
    }
    if (measurement.mode === 'process') {
        return processMeasurement(measurement);
    }
    const strategy = measurement.mode === 'sync'
        ? measurementStrategy(measurement.collectors)
        : asyncMeasurementStrategy(measurement.collectors);
    const target = readMeasurementTarget(measurement);
    return target === null ? strategy : withMeasurementTarget(target, strategy);
}

export function resolveMeasurement(measurement: BenchmarkMeasurement): BenchmarkMeasurement {
    const plain = plainMeasurement(measurement);
    const timeline = measurementTimelinePolicy(measurement);
    return timeline === null ? plain : timelineMeasurement(plain, timeline);
}
