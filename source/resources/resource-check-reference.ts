import { z } from 'zod/v4';
import { compareExactly } from '../compare/raw-comparison.ts';
import { attachImplementationParticipants } from '../implementation-participant.ts';
import { readImplementationExport, type ImplementationReference } from '../implementation-reference.ts';
import { ambientValue } from '../platform/platform.ts';
import type { PortableValue } from '../portable-value.ts';
import type { AnyResourceDefinition, Awaitable } from './resource-definition-shape.ts';
import type {
    ResourceCheckObserverReference,
    ResourceCheckInstaller,
    ResourceCheckInstallationContext,
    ResourceCheckObservation
} from './resource-check-registration.ts';

export function defineResourceCheckObserverReference<
    Resource extends AnyResourceDefinition,
    Input extends PortableValue
>(
    reference: ImplementationReference<Input>
): ResourceCheckObserverReference<Resource> {
    type Implementation = (
        context: ResourceCheckInstallationContext<Resource>,
        input: Input
    ) => Awaitable<ResourceCheckObservation>;
    const binding = ambientValue<Implementation>(Symbol('admitted resource observer'), 'attempt');
    const inputs = ambientValue<Input>(Symbol('admitted resource observer input'), 'attempt');
    const installer: ResourceCheckInstaller<Resource> = async function (context) {
        const implementation = binding.read();
        const input = inputs.read();
        if (implementation === undefined || input === undefined) {
            throw new TypeError('Resource observer implementation was not admitted.');
        }
        return await implementation(context, input);
    };
    return attachImplementationParticipants(
        Object.assign(installer, { kind: 'resource-check-observer-reference' as const }),
        [ {
            key: `observer:${reference.module.moduleUrl}:${reference.module.exportName}`,
            role: 'observer',
            scope: null,
            binding: null,
            reference,
            bind(namespace, facts, context) {
                const implementation = readImplementationExport(
                    namespace,
                    facts,
                    z
                        .custom<Implementation>(function (value) {
                            return typeof value === 'function';
                        })
                        .parse
                );
                const input = reference.parseInput(reference.input, context);
                if (!compareExactly(input, facts.input)) {
                    throw new TypeError('Observer inputs changed; prepare and collect a new run.');
                }
                return {
                    async run(operation) {
                        return await binding.runWith(implementation, async function () {
                            return await inputs.runWith(input, operation);
                        });
                    }
                };
            }
        } ]
    );
}
