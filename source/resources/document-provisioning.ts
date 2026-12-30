import type { WorkId } from '../test-backbone/identity.ts';
import { documentProvisioning } from './runtime-definition.ts';
import { runtimeMatrixDefinitionApi, type RuntimeGraphLeaf } from './runtime-matrix-definition.ts';

export function provisionSelectedDocument(graph: RuntimeGraphLeaf, work: WorkId): RuntimeGraphLeaf | null {
    if (graph.kind === 'runtime') {
        return documentProvisioning(graph);
    }
    const selected = Object.values(graph.variants).find(function isSelected(variant) {
        return work.runtimes.some(function matchesVariant(runtime) {
            return runtime.name === graph.name && runtime.variantId === variant.id;
        });
    });
    const provisioning = selected === undefined ? null : documentProvisioning(selected.runtime);
    return selected === undefined || provisioning === null ? null : runtimeMatrixDefinitionApi.defineRuntimeMatrix({
        name: graph.name,
        variants: { [selected.id]: provisioning }
    });
}
