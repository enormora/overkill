import { z } from 'zod';
import type { JsonValue, ReadonlyDeep } from 'type-fest';
import { snapshotReusablePortableValue } from '../portable-value.ts';

const parsedContainers = new WeakSet();

const adapterFactsSchema: z.ZodType<ReadonlyDeep<JsonValue>> = z.lazy(function () {
    return z.union([
        z.null(),
        z.string(),
        z.boolean(),
        z.number(),
        z.custom<ReadonlyDeep<JsonValue>>(function wasParsed(value) {
            return typeof value === 'object' && value !== null && parsedContainers.has(value);
        }),
        z.array(adapterFactsSchema).readonly(),
        z.record(z.string(), adapterFactsSchema).readonly()
    ]);
});

function retainAdapterFacts(facts: ReadonlyDeep<JsonValue>): ReadonlyDeep<JsonValue> {
    if (typeof facts === 'object' && facts !== null) {
        parsedContainers.add(facts);
    }
    return facts;
}

export function parseAdapterFacts(value: unknown): ReadonlyDeep<JsonValue> {
    return retainAdapterFacts(adapterFactsSchema.parse(value));
}

export function snapshotAdapterInputs(value: unknown): ReadonlyDeep<JsonValue> {
    return retainAdapterFacts(snapshotReusablePortableValue(value));
}
