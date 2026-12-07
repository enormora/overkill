import { defineCompositeAssertion } from '@overkill-dev/test/assert';
import { suite, test } from '@overkill-dev/test';
import { runNativeProject, type NativeProjectResult } from '../../../../test-support/native-type-project.ts';

const selectedTitles = [ 'exposes run', 'accepts a name' ];

const nativeDiagnostics = defineCompositeAssertion({
    name: 'native assertion diagnostics',
    assert(check, result: NativeProjectResult) {
        const diagnostics = result.diagnostics.join('\n');
        const callbackEvidence = result.checkerFacts?.compilers[0]?.evidence?.filter(
            function ownedByCallback(evidence) {
                return evidence.owners.some(function matchesCallback(owner) {
                    return owner.case.title === 'nested';
                });
            }
        );
        const callEvidence = result.diagnostics.flatMap(function observedFailure(message) {
            const marker = [ 'TS2345', 'Call accepted' ].find(function matches(choice) {
                return message.includes(choice);
            });
            return marker ?? [];
        });
        return check.group([
            check.includes(diagnostics, 'lacksKey'),
            check.includes(diagnostics, 'keys: "run"'),
            check.includes(diagnostics, 'Type relation equal'),
            check.equal(callbackEvidence?.length, 2),
            check.deepEqual(callEvidence, [ 'TS2345', 'TS2345', 'Call accepted' ])
        ]);
    }
});

export const testNode = suite('authored type assertions', [
    test('reports and selects type-table, inferred callback, and call assertions', async function (scope) {
        const definitions = `type PublicApi = { readonly run?: () => void };
const describe = types.table({
    title: 'public API',
    cases: [
        { title: 'exposes run', assertions: [types.hasKey<PublicApi, 'run'>()] },
        { title: 'hides run', assertions: [types.equal<1, 1>(), types.lacksKey<PublicApi, 'run'>()] }
    ]
});
function supply(callback: (value: string) => void): void { callback('Ada'); }
const inferredCallback=test('nested',scope=>{
    supply(value => {
        scope.assert(types.equal<typeof value,string>());
        scope.assert(types.equal<typeof value,number>());
    });
    return scope.assert.collect();
});
function greet(name: string): string { return name; }
function overloaded(value: string): string;
function overloaded(value: number): number;
function overloaded(value: string | number): string | number { return value; }
const callAssertions=[
    test('accepts a name',scope=>{
        bodyCalls++;
        scope.assert(types.acceptsCall, () => greet('Adá'));
        return scope.assert.collect();
    }),
    test('requires a name',scope=>{
        scope.assert(types.rejectsCall('argument-count'), () => greet());
        scope.assert(types.rejectsCall('argument-type'), () => greet(42));
        scope.assert(types.rejectsCall('no-matching-overload'), () => overloaded(true));
        return scope.assert.collect();
    }),
    test('reports a different reason',scope=>{
        scope.assert(types.rejectsCall('argument-count'), () => greet(42));
        return scope.assert.collect();
    }),
    test('reports an unexpectedly rejected call',scope=>{
        scope.assert(types.acceptsCall, () => greet(42));
        return scope.assert.collect();
    }),
    test('reports an unexpectedly valid call',scope=>{
        scope.assert(types.rejectsCall('argument-count'), () => greet('Ada'));
        return scope.assert.collect();
    })
];
const nodes = [describe, inferredCallback, ...callAssertions];`;
        const full = await runNativeProject(scope.cleanup, definitions, null);
        const selected = await runNativeProject(scope.cleanup, definitions, selectedTitles);
        scope.assert.deepEqual(full.errors, []);
        scope.assert.deepEqual(full.completions, [
            { title: 'exposes run', verdict: 'pass' },
            { title: 'hides run', verdict: 'fail' },
            { title: 'nested', verdict: 'fail' },
            { title: 'accepts a name', verdict: 'pass' },
            { title: 'requires a name', verdict: 'pass' },
            { title: 'reports a different reason', verdict: 'fail' },
            { title: 'reports an unexpectedly rejected call', verdict: 'fail' },
            { title: 'reports an unexpectedly valid call', verdict: 'fail' }
        ]);
        scope.assert(nativeDiagnostics, full);
        scope.assert.equal(full.bodyCalls, 0);
        scope.assert.deepEqual(selected.errors, []);
        scope.assert.deepEqual(selected.completions, [
            { title: 'exposes run', verdict: 'pass' },
            { title: 'accepts a name', verdict: 'pass' }
        ]);
        return scope.assert.collect();
    }),
    test('keeps unrelated callback diagnostics as project errors', async function (scope) {
        const definitions = `function greet(name: string): string { return name; }
function supply(callback: () => string): string { return callback(); }
const nodes=[test('unrelated callback error',scope=>{
    scope.assert(types.rejectsCall('argument-type'), () => supply(() => greet(42)));
    return scope.assert.collect();
})];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert.equal(result.summary.inconclusive, 1);
        scope.assert.includes(result.errors.join('\n'), 'TS2345');
        return scope.assert.collect();
    }),
    test('does not attribute a probe through a shadowed scope', async function (scope) {
        const definitions = `function greet(name: string): string { return name; }
const nodes=[test('shadowed scope',scope=>{
    function nested(scope: engine.TestScope): void {
        scope.assert(types.rejectsCall('argument-count'), () => greet());
    }
    void nested;
    return scope.assert.collect();
})];`;
        const result = await runNativeProject(scope.cleanup, definitions, null);
        scope.assert.equal(result.summary.inconclusive, 1);
        scope.assert.includes(result.errors.join('\n'), 'TS2554');
        return scope.assert.collect();
    })
]);
