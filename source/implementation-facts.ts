import { isAbsolute } from 'node:path';
import type {
    ImplementationFacts,
    ImplementationInputContext,
    ImplementationReference
} from './implementation-reference.ts';
import { snapshotPortableValue, type PortableValue } from './portable-value.ts';

export function implementationFacts<Input extends PortableValue>(
    reference: ImplementationReference<Input>,
    context: ImplementationInputContext
): ImplementationFacts {
    if (!isAbsolute(context.projectRoot)) {
        throw new TypeError('Implementation preparation requires an absolute project root.');
    }
    return Object.freeze({
        module: reference.module,
        realm: reference.realm,
        version: reference.version,
        input: snapshotPortableValue(reference.parseInput(reference.input, context)),
        dynamicModules: reference.dynamicModules
    });
}
