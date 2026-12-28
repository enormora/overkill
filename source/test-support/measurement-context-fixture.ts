import { createDeterministicClock } from '@enormora/clock';
import { testDouble } from '@overkill-dev/test';
import type { MeasurementContext } from '../bench/measurement-context.ts';
import { createMeasurementDeadline } from '../bench/measurement-shutdown.ts';
import { createDefaultWorkId } from '../test-backbone/identity.ts';
import { installNodePlatform } from '../platform/install-node-platform.ts';

installNodePlatform();

const unavailable = { kind: 'unavailable', reason: 'In-memory test target.' } as const;

export const fixedMeasurementContext: MeasurementContext = {
    invocation: {
        execution: 'measurement-region-test',
        work: createDefaultWorkId({ file: null, title: 'region', suite: [], params: null }),
        attempt: { index: 0 },
        phase: 'measured',
        index: 0
    },
    target: {
        identity: {
            name: 'test',
            version: '1',
            scope: 'executing-runtime',
            semantics: {},
            clock: 'fixed',
            instance: 'test',
            document: null
        },
        normalization: 'raw',
        nowMicroseconds: testDouble.returns(0),
        garbageCollection: unavailable,
        cooldown: unavailable
    },
    collectorTiming: {
        nowMilliseconds: testDouble.returns(0),
        startShutdown() {
            const clock = createDeterministicClock({ initialUnixEpochMicroseconds: 0n });
            return createMeasurementDeadline(clock, 2000);
        }
    },
    infrastructureError() {
        return undefined;
    },
    record() {
        return undefined;
    }
};

export function advancingMeasurementContext(): MeasurementContext {
    let now = 0;
    return {
        ...fixedMeasurementContext,
        target: {
            ...fixedMeasurementContext.target,
            nowMicroseconds() {
                now += 1;
                return now;
            }
        }
    };
}
