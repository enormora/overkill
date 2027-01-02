import type { AssertionResult } from '../assertion-protocol/assertion-node.ts';
import type { ResolvableSourceLocations } from '../assertion-protocol/assertion-node-shape.ts';
import type { BenchmarkBody, BenchmarkScope } from '../test-backbone/test-node.ts';
import { mapComposedResourceBody } from '../packages/test/resource-wrapper-composition.ts';
import {
    isBodyReference,
    mapBodyReference,
    executableBody,
    type BodyImplementation,
    readTestBodyFamily,
    resolveTestBodyWorkload
} from '../test-backbone/test-body.ts';
import { directBenchmarkEnvironment, benchmarkLifecyclePolicy } from './benchmark-execution-context.ts';
import { collectBenchmarkNormalization } from './benchmark-normalization.ts';
import { workload } from './workload.ts';
import { sampleBenchmark } from './benchmark-sampling.ts';
import type { ResolvedBenchmarkDefinition } from './benchmark-definition-resolution.ts';

type BenchmarkFields = Readonly<Record<string, unknown>>;

function authoredResources(resources: unknown): BenchmarkFields {
    if (typeof resources !== 'object' || resources === null) {
        return {};
    }
    const authored = Object.entries(resources).filter(function isAuthored([ name ]) {
        return !name.startsWith('calibration:');
    });
    return authored.length === 0 ? {} : { resources: Object.fromEntries(authored) };
}

function attachedFields(context: BenchmarkFields, scope: BenchmarkScope): BenchmarkFields {
    const { attachments, resources, ...fields } = context;
    const attached = Object.entries(fields).filter(function isAttached([ name ]) {
        return !Object.hasOwn(scope, name);
    });
    const authored = { ...Object.fromEntries(attached), ...authoredResources(resources) };
    return Object.keys(authored).length === 0 ? authored : { ...authored, attachments };
}

function benchmarkContext(
    context: BenchmarkFields,
    scope: BenchmarkScope,
    workloadFields: BenchmarkFields
): BenchmarkFields {
    return {
        ...attachedFields(context, scope),
        ...workloadFields,
        assert: scope.checks.assert,
        require: scope.checks.require
    };
}

export function benchmarkResourceEnvelope(
    measure: BodyImplementation<never, unknown>,
    definition: ResolvedBenchmarkDefinition,
    locations: ResolvableSourceLocations
): BodyImplementation<BenchmarkScope, ReturnType<BenchmarkBody>> {
    if (isBodyReference(measure)) {
        return mapBodyReference(measure, function envelope(bound) {
            return executableBody(benchmarkResourceEnvelope(bound, definition, locations));
        });
    }
    return async function executeBenchmark(original: BenchmarkScope): Promise<AssertionResult> {
        const scope = directBenchmarkEnvironment(original);
        const selected = definition.summary.workloads.find(function selectedWorkload(work) {
            return work.name === scope.workload.name;
        });
        const budgets = definition.budgets.get(scope.workload.name);
        if (selected === undefined || budgets === undefined) {
            throw new TypeError('Selected workload is absent from the benchmark definition.');
        }
        const selectedBody = resolveTestBodyWorkload(measure, { id: scope.workload, parameters: selected.parameters });
        const envelope = mapComposedResourceBody(
            selectedBody,
            async function sampleResourceEnvelope(body, context) {
                const profiling = scope.benchmarkEnvironment?.profiling;
                const input = {
                    lifecycle: benchmarkLifecyclePolicy(definition.lifecycle, scope),
                    body,
                    context: benchmarkContext(
                        context,
                        scope,
                        definition.workloadVisibility === 'named' ? { workload: selected } : {}
                    ),
                    scope,
                    workload: workload(selected.name, selected.parameters),
                    measurement: definition.measurement,
                    budgets,
                    diagnostics: definition.summary.diagnostics,
                    policy: definition.summary.policy,
                    locations
                };
                const normalization = profiling === undefined
                    ? await collectBenchmarkNormalization(scope, Reflect.get(context, 'resources'), definition)
                    : null;
                return await sampleBenchmark({ ...input, normalization });
            },
            'benchmark',
            readTestBodyFamily(selectedBody)
        );
        const resourceScope = { ...scope, workload: workload(selected.name, selected.parameters) };
        return await envelope(resourceScope);
    };
}
