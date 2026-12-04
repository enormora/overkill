import type { Writable } from 'type-fest';
import type {
    PropertyPolicy,
    PropertyInvocationSummary,
    PropertyTrialPosition
} from '../packages/engine/engine.entry-point.ts';
import type { GeneratorContext } from './generator-backend.ts';

export type PropertyAccounting = PropertyInvocationSummary['accounting'];
export type PropertyPhase = keyof PropertyAccounting['phases'];
type TrialCounts = PropertyAccounting['phases'][PropertyPhase];

function createPhaseCounts(): Record<PropertyPhase, Writable<TrialCounts>> {
    return {
        'checked-in-corpus': { executed: 0, rejected: 0 },
        'local-cache': { executed: 0, rejected: 0 },
        examples: { executed: 0, rejected: 0 },
        'automatic-edges': { executed: 0, rejected: 0 },
        exhaustive: { executed: 0, rejected: 0 },
        exploration: { executed: 0, rejected: 0 },
        confirmation: { executed: 0, rejected: 0 },
        shrinking: { executed: 0, rejected: 0 },
        witness: { executed: 0, rejected: 0 }
    };
}

export type PropertyWork = {
    readonly context: GeneratorContext;
    readonly enterPhase: (phase: PropertyPhase) => void;
    readonly execute: () => void;
    readonly phase: () => PropertyPhase;
    readonly trialPosition: () => PropertyTrialPosition | null;
    readonly snapshot: () => PropertyAccounting;
};

const workExhausted = new Error('Property work exhausted.');
const domainExhausted = new Error('Property domain exhausted.');

export function propertyExhaustion(error: unknown): 'generation-exhausted' | 'work-exhausted' | null {
    if (error === workExhausted) {
        return 'work-exhausted';
    }
    return error === domainExhausted ? 'generation-exhausted' : null;
}

function snapshotTrialCounts(counts: TrialCounts): TrialCounts {
    return Object.freeze({ executed: counts.executed, rejected: counts.rejected });
}

export function createPropertyWork(
    policy: Pick<PropertyPolicy, 'maxDepth' | 'maxShrinkWork' | 'maxSize' | 'maxWork'>,
    signal: AbortSignal
): PropertyWork {
    let phase: PropertyPhase = 'checked-in-corpus';
    let workConsumed = 0;
    let shrinkWork = 0;
    const phases = createPhaseCounts();
    return {
        phase() {
            return phase;
        },
        trialPosition() {
            const index = phases[phase].executed;
            return index === 0 ? null : { phase, index };
        },
        context: {
            maxSize: policy.maxSize,
            maxDepth: policy.maxDepth,
            consumeWork() {
                signal.throwIfAborted();
                if (workConsumed === policy.maxWork) {
                    throw workExhausted;
                }
                if (phase === 'shrinking' || phase === 'confirmation') {
                    if (shrinkWork === policy.maxShrinkWork) {
                        throw workExhausted;
                    }
                    shrinkWork += 1;
                }
                workConsumed += 1;
            },
            rejectInput() {
                phases[phase].rejected += 1;
            },
            exhaustDomain() {
                throw domainExhausted;
            }
        },
        enterPhase(value) {
            phase = value;
        },
        execute() {
            phases[phase].executed += 1;
        },
        snapshot() {
            return Object.freeze({
                phases: Object.freeze({
                    'checked-in-corpus': snapshotTrialCounts(phases['checked-in-corpus']),
                    'local-cache': snapshotTrialCounts(phases['local-cache']),
                    examples: snapshotTrialCounts(phases.examples),
                    'automatic-edges': snapshotTrialCounts(phases['automatic-edges']),
                    exhaustive: snapshotTrialCounts(phases.exhaustive),
                    confirmation: snapshotTrialCounts(phases.confirmation),
                    shrinking: snapshotTrialCounts(phases.shrinking),
                    witness: snapshotTrialCounts(phases.witness),
                    exploration: snapshotTrialCounts(phases.exploration)
                }),
                workConsumed
            });
        }
    };
}
