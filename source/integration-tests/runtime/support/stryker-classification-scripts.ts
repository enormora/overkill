import { stallTestThread } from './stall-test-thread.ts';

const caseTimeoutMilliseconds = 500;
const cleanupOverrunMilliseconds = 250;

export const strykerClassificationScript = String.raw`
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
const [adapter, engine, configApi, serializedFixture, processModel, freshState, api] = process.argv.slice(1);
const {strykerPlugins} = await import(adapter);
const {TestStatus} = await import(api);
const {mutants,scenarios} = JSON.parse(serializedFixture);
const batched = scenarios.length > 1;
await writeFile('package.json','{"type":"module"}');
const caseTimeoutMilliseconds = ${caseTimeoutMilliseconds};
const cleanupDelay = ${JSON.stringify(stallTestThread(caseTimeoutMilliseconds + cleanupOverrunMilliseconds))};
function effectForScenario(scenario,index) {
    const cleanupError = scenario.includes('cleanup-error');
    const delayedCleanup = "scope.cleanup(()=>{"+cleanupDelay+
        (cleanupError ? "throw new Error('cleanup sentinel');" : '')+"});";
    const effects = {
        assertion:"scope.assert.true(value());",
        body:"if(!value())throw new Error('body sentinel');",
        contract:"if(!value())scope.plan(2);",
        leak:"if(!value())pendingPromises.push(new Promise(()=>{}));",
        console:"if(!value())console.log('console sentinel');",
        permission:"if(!value())throw Object.assign(new Error('permission sentinel'),"+
            "{code:'ERR_ACCESS_DENIED',permission:'FileSystemWrite',resource:'/denied'});",
        rejection:"if(!value()){Promise.reject(new Error('rejection sentinel'));"+
            "await new Promise(resolve=>setImmediate(resolve));}",
        exception:"if(!value()){queueMicrotask(()=>{throw new Error('exception sentinel');});"+
            "await new Promise(resolve=>setImmediate(resolve));}",
        cleanup:"if(!value())scope.cleanup(()=>{throw new Error('cleanup sentinel');});",
        'cleanup-policy':"if(!value())scope.cleanup(()=>{console.log('cleanup policy sentinel');});",
        'pre-case':"",
        'kill-cleanup-timeout':"scope.assert.true(value());if(!value())"+delayedCleanup,
        'kill-cleanup-error-timeout':"scope.assert.true(value());if(!value())"+delayedCleanup,
        'continued-timeout':continuedMutation(index,delayedCleanup),
        'continued-cleanup-error-timeout':continuedMutation(index,delayedCleanup)
    };
    const effect = effects[scenario];
    assert.notEqual(effect,undefined);
    return effect;
}
function continuedMutation(index,cleanup) {
    return "if(!value()){if((mutatedCases["+index+"]=(mutatedCases["+index+"]??0)+1)===1){"+
        "scope.assert.true(value());}else{"+cleanup+"}}";
}
const fixtures = scenarios.map((scenario,index)=>{
    const titles = scenario.startsWith('continued-')
        ? (batched ? [scenario+' first',scenario+' second'] : ['first case','second case'])
        : [batched ? scenario : 'affected case'];
    const mutant = batched ? mutants.find(candidate=>candidate.location.start.line===index) : mutants[0];
    assert.ok(mutant,scenario);
    return {scenario,titles,mutant,index,exportName:batched ? 'mutantValue'+index : 'value'};
});
assert.equal(mutants.length,fixtures.length);
const before = scenarios.includes('pre-case') ? "if(!subject.value())throw new Error('pre-case sentinel');" : '';
const cases = fixtures.flatMap(({scenario,titles,exportName,index})=>titles.map(title=>{
    const controls = JSON.stringify(scenario.endsWith('timeout')
        ? {timeoutMilliseconds:caseTimeoutMilliseconds} : {});
    return "createTestCase({...metadata,controls:"+controls+",title:"+JSON.stringify(title)+
        ",async body(scope){const value=subject."+exportName+";"+effectForScenario(scenario,index)+
        "scope.assert.true(true);return scope.assert.collect();}})";
})).join(',');
await writeFile('case.test.mjs','import {createSuite,createTestCase} from '+JSON.stringify(engine)+';'+
    "import * as subject from './subject.mjs';"+before+
    "const pendingPromises=[];const mutatedCases=[];const metadata={annotations:{},controls:{},"+
    "definitionLocations:[{kind:'unknown'}]};"+
    "export const testNode=createSuite({...metadata,title:'classification',children:["+cases+"]});");
await writeFile('overkill.config.mjs','import {defineConfig} from '+JSON.stringify(configApi)+';'+
    'export const config=defineConfig('+JSON.stringify({profiles:{microtest:{testFamily:'microtest',
        files:{include:['case.test.mjs']},execution:{processModel,scheduling:'concurrent'},
        timeouts:{collectionMilliseconds:30000,softMilliseconds:30000,hardMilliseconds:60000}
    }}})+');');
const runner = strykerPlugins[0].factory({overkill:{configPath:'overkill.config.mjs',
    freshState:freshState === 'true',seed:'42'}},
    {[process.cwd()+'/subject.mjs']:{mutate:true}},{info(){}});
try {
    const dry = await runner.dryRun({coverageAnalysis:batched ? 'perTest' : 'off',timeout:30000,disableBail:false});
    assert.equal(dry.status,'complete',JSON.stringify(dry));
    assert.equal(dry.tests.length,fixtures.flatMap(fixture=>fixture.titles).length,JSON.stringify(dry));
    assert.ok(dry.tests.every(test=>test.status===TestStatus.Success),JSON.stringify(dry));
    for (const fixture of fixtures) {
        await verifyMutant(fixture,dry);
    }
} finally {await runner.dispose();}
console.log('classification passed');

async function verifyMutant({scenario,titles,mutant},dry) {
    const continued = scenario.startsWith('continued-');
    const cleanupError = scenario.includes('cleanup-error');
    const timedOut = scenario.endsWith('timeout');
    const tests = batched
        ? dry.tests.filter(test=>titles.some(title=>test.name==='classification > '+title))
        : dry.tests;
    assert.equal(tests.length,titles.length,scenario);
    const [test] = tests;
    if(batched){
        const hits = scenario.startsWith('kill-cleanup-') ? 2 : 1;
        for(const selected of tests){
            assert.deepEqual(dry.mutantCoverage.perTest[selected.id],{[mutant.id]:hits},scenario);
        }
    }
    const options = {activeMutant:mutant,mutantActivation:scenario === 'pre-case' ? 'static' : 'runtime',
        reloadEnvironment:false,sandboxFileName:process.cwd()+'/subject.mjs',timeout:30000,disableBail:continued,
        ...(batched ? {testFilter:tests.map(selected=>selected.id)} : {})};
    const result = await runner.mutantRun(options);
    const error = scenario === 'cleanup' || scenario === 'pre-case' || cleanupError;
    assert.equal(result.status,error ? 'error' : timedOut ? 'timeout' : 'killed',JSON.stringify(result));
    if(timedOut){
        const message=error ? result.errorMessage : result.reason;
        for(const selected of tests){assert.ok(message.includes(selected.id),JSON.stringify(result));}
        assert.ok(message.includes('assertion'),message);
        assert.ok(message.includes('timeout'),message);
        assert.ok(message.includes('deadlineMilliseconds: '+caseTimeoutMilliseconds),JSON.stringify(result));
        if(error){assert.ok(message.includes('cleanup sentinel'),message);}
    }
    if(error){
        if(scenario === 'pre-case'){
            const loadFailure = 'Failed to load test module: case.test.mjs: pre-case sentinel';
            const message = processModel === 'supervised-process'
                ? 'Eligible test catalog changed under mutation.\n' + loadFailure
                : loadFailure;
            assert.equal(result.errorMessage,message);
        } else {assert.ok(result.errorMessage.includes('cleanup sentinel'),result.errorMessage);}
    } else if(!timedOut) {
        assert.deepEqual(result.killedBy,[test.id]);
        assert.equal(result.nrOfTests,1);
        assert.ok(result.failureMessage.includes(test.id));
        const diagnostic = scenario === 'leak' ? /async-leak/ : scenario === 'console' || scenario === 'cleanup-policy'
            ? /console/
            : /assertion|sentinel|plan-mismatch/;
        assert.match(result.failureMessage,diagnostic);
    }
}
`;
