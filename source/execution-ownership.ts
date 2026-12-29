import type { AttemptId, CaseId, WorkId } from './test-backbone/identity.ts';
import { ambientValue } from './platform/platform.ts';

export type ObservationLifetime = {
    readonly open: () => boolean;
    readonly close: () => void;
    readonly register: (dispose: () => void) => () => void;
};

export type RunOwner = ObservationLifetime & { readonly identity: symbol; };
export type AttemptOwner = ObservationLifetime & {
    readonly identity: symbol;
    readonly caseId: CaseId;
    readonly workId: WorkId;
    readonly attempt: AttemptId;
};

export type ObservationOwner = {
    readonly kind: 'attempt';
    readonly run: RunOwner;
    readonly attempt: AttemptOwner;
} | {
    readonly kind: 'infrastructure';
    readonly run: RunOwner | null;
} | {
    readonly kind: 'run';
    readonly run: RunOwner;
};

const ownership = ambientValue<ObservationOwner>(Symbol.for('@overkill-dev/engine/executionObservation'), 'caller');

export function observingInfrastructure(): boolean {
    return ownership.read()?.kind === 'infrastructure';
}

export function currentAttemptIdentity(): symbol | null {
    const owner = ownership.read();
    if (owner?.kind !== 'attempt' || !owner.run.open() || !owner.attempt.open()) {
        return null;
    }
    const identity: unknown = Reflect.get(owner.attempt, 'identity');
    return typeof identity === 'symbol' ? identity : null;
}

export function registerExecutionDisposal(dispose: () => void): () => void {
    const run = ownership.read()?.run;
    if (run === null || run === undefined) {
        return function unregisterUnownedDisposal() {
            return undefined;
        };
    }
    return run.register(dispose);
}

export function withRunnerInfrastructure<Value>(operation: () => Value): Value {
    return ownership.runWith({ kind: 'infrastructure', run: ownership.read()?.run ?? null }, operation);
}

export function currentExecutionOwner(): ObservationOwner | undefined {
    return ownership.read();
}
export function withExecutionOwner<Value>(owner: ObservationOwner, operation: () => Value): Value {
    return ownership.runWith(owner, operation);
}

export type RunIdentity = { readonly id: string; readonly startedAt: string; };
const runIdentities = ambientValue<RunIdentity>(Symbol.for('@overkill-dev/run/identity'), 'attempt');
export function currentRunIdentity(): RunIdentity | null {
    return runIdentities.read() ?? null;
}
export function withRunIdentity<Value>(identity: RunIdentity, operation: () => Value): Value {
    return runIdentities.runWith(identity, operation);
}

type AssertionBodyExecutor = <Value>(body: () => Promise<Value> | Value) => Promise<Value>;

const bodyExecutor = Symbol.for('@overkill-dev/assertion-body-execution/v1');

export function attachAssertionBodyExecutor<Scope extends Readonly<Record<string, unknown>>>(
    scope: Scope,
    execute: AssertionBodyExecutor
): Scope {
    return Object.assign(scope, { [bodyExecutor]: execute });
}

function isAssertionBodyExecutor(value: unknown): value is AssertionBodyExecutor {
    return typeof value === 'function';
}

export function runScopedAssertionBody<Value>(
    scope: unknown,
    body: () => Promise<Value> | Value
): Promise<Value> | Value {
    if (typeof scope !== 'object' || scope === null) {
        return body();
    }
    const execute: unknown = Reflect.get(scope, bodyExecutor);
    return isAssertionBodyExecutor(execute) ? execute(body) : body();
}
