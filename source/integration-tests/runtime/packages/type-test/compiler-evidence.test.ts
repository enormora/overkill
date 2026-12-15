import { suite, test } from '@overkill-dev/test';
import { runNativeProject } from '../../../../test-support/native-type-project.ts';

const sharedBody = `const nodes=[table({title:'rows',cases:[1,2],test:scope=>{
    bodyCalls++;scope.assert(types.of(scope.parameters).equal<number>());return scope.assert.collect();
}})];`;

const changedAfterChecking = String.raw`const nodes=[test('passing',scope=>{
    bodyCalls++;scope.assert(types.of<string>().equal<string>());return scope.assert.collect();
})];
const {Program}=await import('typescript-compiler/async');
const {appendFileSync}=await import('node:fs');
const semanticDiagnostics=Program.prototype.getSemanticDiagnostics;
let changed=false;
Program.prototype.getSemanticDiagnostics=async function readDiagnostics(
    this:import('typescript-compiler/async').Program,
    ...args:Parameters<typeof semanticDiagnostics>
){
    events.push('compiler-diagnostics');
    const diagnostics=await semanticDiagnostics.apply(this,args);
    if(!changed){
        changed=true;appendFileSync(import.meta.filename,'\n');
    }
    return diagnostics;
};`;

export const testNode = suite('compiler evidence', [
    test('assigns one compiler-versioned result to each table case', async function (scope) {
        const result = await runNativeProject(scope.cleanup, sharedBody, null);
        scope.assert.equal(result.status, 'passed', { message: result.errors.join('\n') });
        scope.assert.equal(result.summary.passed, 2);
        scope.assert.equal(result.logicalCaseCount, 2);
        scope.assert.deepEqual(result.compilerVersions, [ '7.1.1-rc', '7.1.1-rc' ]);
        scope.assert.equal(result.bodyCalls, 0);
        return scope.assert.collect();
    }),
    test('discards compiler evidence when inputs change during checking', async function (scope) {
        const result = await runNativeProject(scope.cleanup, changedAfterChecking, null);
        scope.assert.equal(result.status, 'failed');
        scope.assert.equal(result.summary.passed, 0);
        scope.assert.equal(result.summary.failed, 0);
        scope.assert.deepEqual(result.completions, [ { title: 'passing', verdict: 'inconclusive' } ]);
        scope.assert.deepEqual(result.events, [ 'test-start', 'compiler-diagnostics', 'test-end' ]);
        scope.assert.equal(result.checkerFacts?.compilers[0]?.evidence, undefined);
        scope.assert.includes(result.errors.join('\n'), 'changed after collection');
        scope.assert.equal(result.bodyCalls, 0);
        return scope.assert.collect();
    })
]);
