export const strykerPersistenceScript = `
import assert from 'node:assert/strict';
import { writeFile, readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
const [adapter, engine, configApi, serializedChecks] = process.argv.slice(1);
const {strykerPlugins} = await import(adapter);
const originalRoot = process.cwd();

async function verifyPersistence({name:persistence,serializedMutant}, {stateKey,processModel,freshState}) {
const sandbox = path.join(originalRoot,stateKey,persistence,'sandbox');
const runtimeStateDir = path.join(stateKey,persistence,'custom-state');
process.chdir(sandbox);
const mutant = JSON.parse(serializedMutant);
await writeFile('package.json','{"type":"module"}');
const failedDry=persistence==='failed-dry-recovery';
const blockedMutation=persistence.startsWith('blocked-then-');
const timeout=persistence.endsWith('timeout');
const forbiddenOutput=persistence==='forbidden-output';
const stall="Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)),0,0);";
const effect=timeout
    ? "if(!value()){if(++mutatedCases===1){scope.assert.true(false);}else{"+stall+"}}"
    : forbiddenOutput ? "if(!value()){console.log('forbidden output');}" :
        "scope.assert.true("+(failedDry?'false':'value()')+");";
const titles=timeout?['first admitted case','second admitted case']:['native diagnostic'];
const cases=titles.map(title=>"createTestCase({...metadata,title:"+JSON.stringify(title)+
    ",body(scope){"+effect+"scope.assert.true(true);return scope.assert.collect();}})").join(',');
await writeFile('case.test.mjs','import {createSuite,createTestCase} from '+JSON.stringify(engine)+';'+
    "import {value} from './subject.mjs';let mutatedCases=0;"+
    "const metadata={annotations:{},controls:{},definitionLocations:[{kind:'unknown'}]};"+
    "export const testNode=createSuite({...metadata,title:'diagnostics',children:["+cases+"]});");
await writeFile('overkill.config.mjs','import {defineConfig} from '+JSON.stringify(configApi)+';'+
    'export const config=defineConfig('+JSON.stringify({runtimeStateDir,profiles:{microtest:{
        testFamily:'microtest',
        files:{include:['case.test.mjs']},execution:{processModel,scheduling:'concurrent'},
        timeouts:{collectionMilliseconds:30000,softMilliseconds:timeout?1000:30000,hardMilliseconds:timeout?1500:60000}
    }}})+');');
const state=path.join(originalRoot,runtimeStateDir);
if(failedDry||blockedMutation){await writeFile(state,'blocked');}
const runners=[];
function assertTimeoutEvidence(artifacts) {
    assert.equal(artifacts.length,1);
    const [artifact]=artifacts;
    assert.equal(artifact.source,'boundary-captured');
    assert.equal(artifact.id.subtype,'worker-crash');
    assert.equal(artifact.id.familyVariant,null);
    assert.equal(artifact.id.scope.kind,'case');
    assert.equal(artifact.id.scope.case.title,'second admitted case');
    assert.deepEqual(artifact.id.attempt,{index:0});
    assert.equal(artifact.payload.kind,'worker-crash');
    assert.ok(artifact.payload.reason.includes('hard timeout'),artifact.payload.reason);
    assert.equal(artifact.payload.capture,'automatic');
    assert.equal(artifact.payload.completeness,'best-effort');
    assert.deepEqual(artifact.payload.activeWork,[{
        work:{case:artifact.id.scope.case,runtimes:artifact.id.runtimes,
            workload:artifact.id.workload,familyVariant:null},
        attempt:artifact.id.attempt
    }]);
}
function runner() {
    const instance=strykerPlugins[0].factory({overkill:{configPath:'overkill.config.mjs',
        freshState,seed:'42',
        artifactPersistence:blockedMutation||failedDry||forbiddenOutput?'failures':persistence}},
        {[path.join(originalRoot,'subject.mjs')]:{mutate:true}},{info(){}});
    runners.push(instance);
    return instance;
}
const input={activeMutant:mutant,mutantActivation:'runtime',reloadEnvironment:false,
    sandboxFileName:path.join(sandbox,'subject.mjs'),timeout:30000,disableBail:timeout};
const dryInput={coverageAnalysis:'off',timeout:30000,disableBail:false};
async function assertDryPersistenceRecovery(first,dry) {
    assert.equal(dry.status,'error',JSON.stringify(dry));
    assert.ok(dry.errorMessage.includes('Mutation diagnostic persistence failed'),dry.errorMessage);
    const withoutBaseline=await first.mutantRun(input);
    assert.equal(withoutBaseline.status,'error',JSON.stringify(withoutBaseline));
    assert.ok(withoutBaseline.errorMessage.includes('Campaign dry-run baseline is unavailable'),
        withoutBaseline.errorMessage);
    assert.equal(await readFile(state,'utf8'),'blocked');
    await rm(state);

    const recovered=await first.dryRun(dryInput);
    assert.equal(recovered.status,'complete',JSON.stringify(recovered));
    assert.equal(recovered.tests.length,1);
    assert.equal(recovered.tests[0].name,'diagnostics > native diagnostic');
    const campaigns=await readdir(path.join(state,'mutation'));
    assert.equal(campaigns.length,1);
    const campaignDirectory=path.join(state,'mutation',campaigns[0]);
    const invocations=await readdir(campaignDirectory);
    assert.equal(invocations.length,1);
    const file=path.join(campaignDirectory,invocations[0],'diagnostics.json');
    const document=JSON.parse(await readFile(file,'utf8'));
    assert.equal(document.execution.kind,'dry');
    assert.equal(document.diagnostics.perTest.length,1);
    assert.equal(document.diagnostics.perTest[0].id.title,'native diagnostic');
    assert.equal(document.diagnostics.perTest[0].outcome.kind,'fail');
}
try {
    const first=runner();
    const dry=await first.dryRun(dryInput);
    if(failedDry) {
        await assertDryPersistenceRecovery(first,dry);
    } else {
        assert.equal(dry.status,'complete',JSON.stringify(dry));

        if(blockedMutation) {
            const rejected=await first.mutantRun(input);
            assert.equal(rejected.status,'error',JSON.stringify(rejected));
            assert.ok(rejected.errorMessage.includes('Mutation diagnostic persistence failed'),rejected.errorMessage);
            assert.ok(rejected.errorMessage.includes('assertion'),rejected.errorMessage);
            assert.equal(await readFile(state,'utf8'),'blocked');
            await rm(state);
        }
        const killed=await first.mutantRun(input);
        const expected=timeout?'timeout':'killed';
        assert.equal(killed.status,expected,JSON.stringify(killed));
        const replacement=runner();
        const repeated=await replacement.mutantRun(input);
        assert.equal(repeated.status,expected,JSON.stringify(repeated));
        if(persistence==='off') {
            await assert.rejects(readdir(state),{code:'ENOENT'});
        } else {
            const campaigns=await readdir(path.join(state,'mutation'));
            assert.equal(campaigns.length,1);
            const campaignDirectory=path.join(state,'mutation',campaigns[0]);
            const invocations=await readdir(campaignDirectory);
            assert.equal(invocations.length,2);
            for(const invocation of invocations) {
                const documentPath=path.join(campaignDirectory,invocation,'diagnostics.json');
                const document=JSON.parse(await readFile(documentPath,'utf8'));
                assert.equal(document.campaign,campaigns[0]);
                assert.equal(document.invocation,invocation);
                assert.equal(document.execution.mutant,mutant.id);
                if(timeout) {
                    assertTimeoutEvidence(document.diagnostics.artifacts);
                } else {
                    assert.deepEqual(document.diagnostics.artifacts,[]);
                }
                if(forbiddenOutput) {
                    assert.ok(document.diagnostics.runnerErrors.some(error=>error.subtype==='runtime-policy'));
                } else {
                    assert.equal(document.diagnostics.perTest[0].id.file,'case.test.mjs');
                    assert.equal(document.diagnostics.perTest[0].outcome.kind,'fail');
                    assert.ok(JSON.stringify(document).includes('assertion'),JSON.stringify(document));
                }
            }
            assert.deepEqual((await readdir(state)).toSorted(),['mutation','storage-admission']);
            const expectedFiles=['case.test.mjs','overkill.config.mjs','package.json','subject.mjs'];
            assert.deepEqual((await readdir(sandbox)).toSorted(),expectedFiles);
        }
    }
} finally {for(const instance of runners){await instance.dispose();}}
process.chdir(originalRoot);
await rm(sandbox,{recursive:true,force:true});
console.log(persistence+' persistence passed');
}
for (const check of JSON.parse(serializedChecks)) {
    for (const scenario of check.scenarios) await verifyPersistence(scenario, check);
}
`;
