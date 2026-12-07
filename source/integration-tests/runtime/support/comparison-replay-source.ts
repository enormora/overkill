import { integrationSdkEntryPoint } from '../../../test-support/integration-sdk-build.ts';
import {
    replayWitnessAuthoringUrl as replayAuthoringUrl,
    replayWitnessPropertyUrl as replayPropertyUrl
} from '../../../test-support/replay-witness-fixture.ts';

function replayCaseDeclaration(title: string, nested: boolean, invocation: string): string {
    return nested
        ? `test(${JSON.stringify(title)}, withProperties(async parent => {
            return await parent.forall({key: 'comparison', ...${invocation}});
        }))`
        : `property({title: ${JSON.stringify(title)}, ...${invocation}})`;
}
const differentialEntryPoint = integrationSdkEntryPoint('differential/differential.entry-point');
const differentialUrl = differentialEntryPoint.href;

function differentialCase(title: string, nested: boolean, mode: 'capture' | 'fixed' | 'replay'): string {
    const invocation = `{
        generator: gen.constant(null).map(() => { throw new Error('unexpected generation'); }),
        examples: ${mode === 'capture' ? '[graph]' : '[]'},
        test: differential({ implementations: [
            { name: 'first', run(input) {
                if (input.left !== input.right || input.self !== input || input.left.value !== 7)
                    throw new Error('corrupted input');
                input.left.value = 8;
                return input.right.value;
            } },
            { name: 'second', async run(input) {
                if (input.left !== input.right || input.self !== input || input.left.value !== 7)
                    throw new Error('corrupted input');
                return input.left.value + ${mode === 'fixed' ? '1' : '0'};
            } }
        ], check(observations, sample) {
            sample.cleanup(() => {
                if (observations[0].input.left.value !== 8) throw new Error('cleanup lost input');
            });
            sample.assert.equal(observations[0].outcome.kind, 'returned');
            sample.assert.equal(observations[1].outcome.kind, 'returned');
            sample.assert.equal(observations[0].input.left.value, 8);
            sample.assert.equal(observations[1].input.left.value, 7);
            sample.assert.deepEqual(observations[0].outcome, observations[1].outcome,
                { message: 'differential mismatch' });
            return sample.assert.collect();
        } })
    }`;
    return `(() => {
        function graph() {
            const shared = {value: 7};
            const input = {left: shared, right: shared};
            input.self = input;
            return input;
        }
        return ${replayCaseDeclaration(title, nested, invocation)};
    })()`;
}

const linearizabilityEntryPoint = integrationSdkEntryPoint('linearizability/linearizability.entry-point');
const linearizabilityUrl = linearizabilityEntryPoint.href;

function linearizabilityCase(
    title: string,
    nested: boolean,
    mode: 'capture' | 'fixed' | 'replay' | 'unstable'
): string {
    const invocation = `{
        generator: gen.constant(null).map(() => { throw new Error('unexpected generation'); }),
        examples: ${mode === 'capture' || mode === 'unstable' ? '[graph]' : '[]'},
        test: linearizability({
            create(sample) {
                attempts += 1;
                const seen = [];
                sample.cleanup(() => {
                    if (JSON.stringify(seen) !== '[7,8,9]') throw new Error('corrupted lane execution');
                });
                return seen;
            },
            run(operation, seen) {
                seen.push(operation.value);
                operation.value = -1;
                return ${{ capture: '1', replay: '1', fixed: '0', unstable: '(attempts === 1 ? 1 : 0)' }[mode]};
            },
            model: {
                initial: () => 0,
                transition(state, observation) {
                    if (observation.operation.value < 7) throw new Error('corrupted model input');
                    return observation.outcome.kind === 'returned' && observation.outcome.value === state
                        ? {kind: 'enabled', state} : {kind: 'disabled'};
                }
            },
            maxWork: 1000
        })
    }`;
    return `(() => {
        let attempts = 0;
        function graph() {
            return [[{value: 7}, {value: 9}], [{value: 8}]];
        }
        return ${replayCaseDeclaration(title, nested, invocation)};
    })()`;
}

const comparisons = [
    { title: 'direct differential contract', declare: differentialCase, nested: false },
    { title: 'nested differential contract', declare: differentialCase, nested: true },
    { title: 'direct linearizability contract', declare: linearizabilityCase, nested: false },
    { title: 'nested linearizability contract', declare: linearizabilityCase, nested: true }
] as const;
type ComparisonReplayMode = 'capture' | 'fixed' | 'replay';
type Comparison = typeof comparisons[number];

function renderComparisonModule(mode: ComparisonReplayMode, entries: readonly Comparison[]): string {
    const declarations = entries.map(function comparison(entry) {
        return entry.declare(entry.title, entry.nested, mode);
    });
    const subjects = new Set(entries.map(function comparisonKind(entry) {
        return entry.declare;
    }));
    return `
${subjects.has(differentialCase) ? `import {differential} from ${JSON.stringify(differentialUrl)};` : ''}
${subjects.has(linearizabilityCase) ? `import {linearizability} from ${JSON.stringify(linearizabilityUrl)};` : ''}
import {gen, property, withProperties} from ${JSON.stringify(replayPropertyUrl)};
import {suite, test} from ${JSON.stringify(replayAuthoringUrl)};
export const testNode = suite("stateful comparisons", [${declarations.join(',')}]);`;
}

export function comparisonReplaySource(mode: 'capture' | 'replay'): string {
    return renderComparisonModule(mode, comparisons);
}

export function comparisonWitnessReplaySource(title: string, mode: 'fixed' | 'replay'): string {
    const comparison = comparisons.find(function matchesTitle(entry) {
        return entry.title === title;
    });
    if (comparison === undefined) {
        throw new Error(`Unknown comparison witness ${title}.`);
    }
    return renderComparisonModule(mode, [ comparison ]);
}

export const comparisonReplayTitles = comparisons.map(function comparisonTitle(comparison) {
    return comparison.title;
});

export function unstableLinearizabilitySource(): string {
    return `import {linearizability} from ${JSON.stringify(linearizabilityUrl)};
import {gen, property} from ${JSON.stringify(replayPropertyUrl)};
export const testNode = ${linearizabilityCase('linearizability contract', false, 'unstable')};`;
}
