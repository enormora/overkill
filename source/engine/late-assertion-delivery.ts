import { withRunnerInfrastructure } from '../execution-ownership.ts';
import { ambientValue, requirePlatform } from '../platform/platform.ts';
import type { RunnerError } from './runner-error.ts';

type LateAssertionSink = (error: RunnerError) => void;

export type LateAssertionDelivery = {
    readonly take: () => readonly RunnerError[];
    readonly seal: () => readonly RunnerError[];
};

const delivery = ambientValue<LateAssertionSink>(Symbol('late assertion delivery'), 'attempt');
const fallbackDelivery = ambientValue<LateAssertionSink>(
    Symbol.for('@overkill-dev/late-assertion-fallback/v1'),
    'attempt'
);

function warnLateAssertion(error: RunnerError): void {
    withRunnerInfrastructure(function warn() {
        requirePlatform().warn(
            'OVERKILL_LATE_ASSERTION_ACTIVITY',
            `${error.message} ${error.diagnostics[0]?.value ?? ''}`
        );
    });
}

export function currentLateAssertionSink(): LateAssertionSink {
    return delivery.read() ?? warnLateAssertion;
}

export async function withLateAssertionDelivery<Value>(
    run: (events: LateAssertionDelivery) => Promise<Value>
): Promise<Value> {
    const fallback = fallbackDelivery.read() ?? warnLateAssertion;
    let pending: RunnerError[] = [];
    let open = true;
    function take(): readonly RunnerError[] {
        const events = pending;
        pending = [];
        return events;
    }
    return await delivery.runWith(function receive(error) {
        if (open) {
            pending.push(error);
        } else {
            fallback(error);
        }
    }, async function runWithDelivery() {
        try {
            return await run({
                take,
                seal() {
                    open = false;
                    return take();
                }
            });
        } finally {
            open = false;
            take().forEach(fallback);
        }
    });
}

export async function withLateAssertionFallback<Value>(
    sink: LateAssertionSink,
    run: () => Promise<Value>
): Promise<Value> {
    return await fallbackDelivery.runWith(sink, run);
}
