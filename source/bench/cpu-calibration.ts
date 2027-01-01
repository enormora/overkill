import {
    expectedCpuCalibrationChecksum,
    runCpuCalibrationWorkload
} from '../packages/run/benchmark-calibration.entry-point.ts';
import { defineCalibrationResource } from './calibration-resource.ts';
import type { CalibrationPolicies, CalibrationResource } from './calibration-definition.ts';
import { threadCpuCollector } from './native-metric-collectors.ts';

function createCpuCalibration(policies: CalibrationPolicies): CalibrationResource {
    return defineCalibrationResource({
        ...policies,
        workload: { name: 'integer-mix', parameters: { iterations: 2_000_000 } },
        version: '2',
        unit: 'microseconds',
        dependencies: {},
        collectors: [ threadCpuCollector() ],
        run(context) {
            const measured = context.measure(runCpuCalibrationWorkload);
            if (measured.value !== expectedCpuCalibrationChecksum) {
                throw new TypeError('CPU calibration checksum changed.');
            }
            return measured.metrics.threadCpuTotalMicroseconds;
        }
    });
}
const defaultCpuCalibration = createCpuCalibration({});
export function cpuCalibration(...configuration: readonly [] | readonly [CalibrationPolicies]): CalibrationResource {
    const [ policies ] = configuration;
    return policies === undefined ? defaultCpuCalibration : createCpuCalibration(policies);
}
