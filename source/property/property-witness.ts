import { z } from 'zod/v4';
import { packageVersion } from '../package-version.ts';
import { propertyCorpusSnapshot, type PropertyExecutionHost } from '../test-backbone/property-execution-host.ts';
import { sourceLocationSchema } from '../test-backbone/identity-schema.ts';
import { caseIdentityKey, runtimeIdentitiesKey } from '../test-backbone/identity.ts';
import { propertyWitnessSchema, type PropertyWitnessFile } from '../test-backbone/witness-file.ts';
import type { PropertyFailureObservation } from '../test-backbone/property-failure-evidence.ts';
import { serializeValue } from '../packages/engine/engine.entry-point.ts';
import { propertySeed } from './property-random.ts';
import type { PropertyInvocationContext } from './property-execution-result.ts';

type WitnessTarget = Readonly<PropertyWitnessFile['target']>;
const producer = await packageVersion(import.meta.url);
export function propertyWitnessTarget(identity: string): WitnessTarget {
    if (identity === 'declared-property') {
        return { kind: 'property-value' };
    }
    const stored: unknown = JSON.parse(identity);
    const keyed = z.tuple([ z.literal('key'), z.string().min(1) ]).safeParse(stored);
    if (keyed.success) {
        return { kind: 'forall', location: { kind: 'unknown' }, occurrence: 0, key: keyed.data[1] };
    }
    const [ location, occurrence ] = z.tuple([ z.string(), z.number().int().nonnegative() ]).parse(
        JSON.parse(identity)
    );
    return { kind: 'forall', location: sourceLocationSchema.parse(JSON.parse(location)), occurrence, key: null };
}

export function confirmedPropertyWitness(
    context: PropertyInvocationContext,
    observation: PropertyFailureObservation,
    failureIdentity: string | null
): PropertyWitnessFile | null {
    const isNotEncodedCaptureKind = observation.capture.kind !== 'encoded';
    if (isNotEncodedCaptureKind || failureIdentity === null) {
        return null;
    }
    if (producer === null) {
        throw new TypeError('Property witness producer metadata is unavailable.');
    }
    const { host, identity } = context;
    const seed = propertySeed(host, identity);
    return propertyWitnessSchema.parse({
        version: 1,
        kind: 'property',
        producedBy: { library: producer.name, libraryVersion: producer.version },
        case: host.workId.case,
        runtimes: Array.from(host.workId.runtimes),
        seed,
        target: propertyWitnessTarget(identity),
        counterexample: observation.capture.input,
        failureIdentity,
        shrinkPath: null
    });
}

export function explicitPropertyKey(invocation: unknown): string | null {
    if (typeof invocation !== 'object' || invocation === null || !Object.hasOwn(invocation, 'key')) {
        return null;
    }
    return z.string().trim().min(1).parse(Reflect.get(invocation, 'key'));
}

function witnessTargetIdentity(target: WitnessTarget): string {
    if (target.kind === 'property-value') {
        return 'declared-property';
    }
    return JSON.stringify(
        target.key === null ? [ JSON.stringify(target.location), target.occurrence ] : [ 'key', target.key ]
    );
}

export function samePropertyTarget(left: WitnessTarget, right: WitnessTarget): boolean {
    return witnessTargetIdentity(left) === witnessTargetIdentity(right);
}

export async function completePropertyTargets(host: PropertyExecutionHost, seen: ReadonlySet<string>): Promise<void> {
    const corpus = propertyCorpusSnapshot(host);
    function absent(entry: PropertyWitnessFile): boolean {
        const { target } = entry;
        const identity = witnessTargetIdentity(target);
        return caseIdentityKey(entry.case) === caseIdentityKey(host.workId.case) &&
            runtimeIdentitiesKey(entry.runtimes) === runtimeIdentitiesKey(host.workId.runtimes) && !seen.has(identity);
    }
    if (corpus.checkedIn.some(absent)) {
        throw new Error('Checked-in corpus invocation target was not reached.');
    }
    if (corpus.localCache.some(absent)) {
        const observation = {
            trial: null,
            capture: { kind: 'unavailable' as const },
            input: serializeValue(undefined),
            failure: serializeValue(undefined)
        };
        await host.recordEvidence({
            summary: null,
            confirmedWitness: null,
            shrinkStatus: null,
            identity: 'unreached-corpus-target',
            original: observation,
            retained: observation,
            diagnostics: [ { reason: 'Skipped incompatible local corpus invocation target.', observation: null } ]
        });
    }
}
