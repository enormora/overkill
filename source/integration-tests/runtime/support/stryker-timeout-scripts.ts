import { stallTestThread } from './stall-test-thread.ts';

export const strykerStartupDeadlinesScript = `
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { channel } from 'node:diagnostics_channel';
const { strykerPlugins } = await import(process.argv[1]);
await writeFile('package.json', '{"type":"module"}');
await writeFile('subject.mjs', 'export const value = true;');
await writeFile('case.test.mjs', 'throw new Error("Unresolved policy admitted collection.");');
await writeFile('overkill.config.mjs', ${JSON.stringify(stallTestThread(null))});
const spawned = channel('child_process');
for (const pending of [false,true]) await verifyStartupDeadline(pending);
console.log('startup deadlines passed');

async function verifyStartupDeadline(pending) {
    const runner = strykerPlugins[0].factory({ overkill: {
        configPath:'overkill.config.mjs', freshState:true, seed:'42'
    } }, { [process.cwd()+'/subject.mjs']:{mutate:true} }, {info(){}});
    const children = [];
    const started = Promise.withResolvers();
    function observeChild({process:child}) {
        children.push(child);
        child.once('spawn', () => started.resolve(child));
    }
    spawned.subscribe(observeChild);
    try {
        const initializing = pending ? runner.init().then(() => null, error => error) : null;
        if (initializing !== null) {
            const child = await Promise.race([
                started.promise,
                initializing.then(() => { throw new Error('Initialization ended before its resolver started.'); })
            ]);
            assert.equal(process.kill(child.pid,0),true);
        }
        const timeout = pending ? 400 : 1500;
        const began = performance.now();
        const dry = await runner.dryRun({coverageAnalysis:'off',timeout,disableBail:false});
        assert.deepEqual(dry,{status:'timeout',reason:'Dry run exceeded its deadline.'});
        assert.ok(performance.now()-began<timeout+10000,'startup deadline exceeded cleanup allowance');
        if (initializing !== null) assert.ok(await initializing instanceof Error);
        assert.equal(children.length,1);
        const [child] = children;
        assert.ok(Number.isInteger(child.pid));
        assert.throws(() => process.kill(child.pid,0),{code:'ESRCH'});
    } finally {
        spawned.unsubscribe(observeChild);
        await runner.dispose();
    }
}
`;

export const strykerTimeoutScript = `
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { setTimeout } from 'node:timers/promises';
const [adapter, engine, configApi, serializedFixture, processModel, api] = process.argv.slice(1);
const { strykerPlugins } = await import(adapter);
const { TestStatus } = await import(api);
const logger = {info(){},debug(){},isDebugEnabled(){return false;}};
const {mutants,scenarios} = JSON.parse(serializedFixture);
const [scenario] = scenarios;
const batched = scenarios.length > 1;
assert.equal(mutants.length,scenarios.length);
const stalled = ${JSON.stringify(stallTestThread(null))};
const observedPhases = processModel === 'in-process' ? ['cleanup','body','collection'] : [];
const observesTimeoutPhase = observedPhases.some(phase=>scenarios.includes(phase));
const enteredPhases = new Set();
const spawned = channel('child_process');
const phaseMarker = phase => 'confirmed blocked mutation '+phase;
function observeChild({process:child}) {
    child.once('spawn',()=>{
        let output='';
        child.stdout?.on('data', chunk=>{
            output+=chunk.toString();
            for(const phase of observedPhases) if(output.includes(phaseMarker(phase))) enteredPhases.add(phase);
        });
    });
}
function blockInPhase(phase) {
    const marker = observedPhases.includes(phase)
        ? 'process.stdout.write('+JSON.stringify(phaseMarker(phase))+');' : '';
    return marker+stalled;
}
const stalledMutant = phase => 'if(!value()){'+blockInPhase(phase)+'}';
const caseSoftMilliseconds = 500;
const slowBody = 'scope.assert.true(true);if(!value()){'+
    'await new Promise(resolve=>setTimeout(resolve,1500));return {kind:"pass"};}';
function timeoutBody(scenario) {
    const cleanup = scenario === 'cleanup' || scenario === 'hit-limit' || scenario === 'hit-limit-error';
    if(!cleanup){return scenario.includes('soft') ? slowBody : stalledMutant(scenario);}
    const sentinel = scenario === 'hit-limit-error'
        ? 'scope.cleanup(()=>{if(globalThis.__stryker__.activeMutant !== undefined){'+
          'throw new Error("cleanup sentinel");}});' : '';
    return sentinel+'scope.cleanup(()=>{'+(scenario.includes('hit-limit') ? 'value();' : stalledMutant(scenario))+'});';
}
const fixtures = scenarios.map((name,index)=>{
    const title = batched ? name : 'affected';
    const controls = JSON.stringify(name === 'case-soft' ? {timeoutMilliseconds:caseSoftMilliseconds} : {});
    const exportName = batched ? 'value'+index : 'value';
    const activeMutant = batched ? mutants.find(mutant=>mutant.location.start.line===index) : mutants[0];
    assert.ok(activeMutant,name);
    const node = 'createTestCase({...metadata,controls:'+controls+',title:'+JSON.stringify(title)+
        ',async body(scope){const value=subject.'+exportName+';'+timeoutBody(name)+
        'scope.assert.true(true);return scope.assert.collect();}})';
    return {name,title,activeMutant,node,exportName};
});
const first = scenario === 'continued'
    ? 'createTestCase({...metadata,title:"first",body(scope){'+
      'scope.assert.true(subject.value());return scope.assert.collect();}}),'
    : '';
const caseModule='import {createSuite,createTestCase} from '+JSON.stringify(engine)+';'+
    'import * as subject from "./subject.mjs";'+
    'const metadata={annotations:{},controls:{},definitionLocations:[{kind:"unknown"}]};'+
    'export const testNode=createSuite({...metadata,title:"timeouts",children:['+
    first+fixtures.map(fixture=>fixture.node).join(',')+']});';
await writeFile('case.test.mjs',caseModule);
const configuration={profiles:{microtest:{testFamily:'microtest',files:{include:['case.test.mjs']},
    execution:{processModel,scheduling:'serial'},timeouts:{collectionMilliseconds:30000,
    softMilliseconds:scenario === 'hard' || scenario === 'soft' || scenario === 'soft-reused' ? 1000 : 30000,
    hardMilliseconds:scenario === 'hard' ? 1500 : scenario === 'soft' || scenario === 'soft-reused' ? 3000 : 60000}}}};
const configHitLimit = fixtures.find(fixture=>fixture.name==='config-hit-limit');
const configError = fixtures.find(fixture=>fixture.name==='config-hit-limit-error');
const configEffect = batched && configHitLimit !== undefined && configError !== undefined
    ? 'import * as configSubject from "./subject.mjs";'+
      'configSubject.'+configHitLimit.exportName+'();try{configSubject.'+configError.exportName+'();}catch{};'+
      'if(globalThis.__stryker__.activeMutant==='+JSON.stringify(configError.activeMutant.id)+') {'+
      'throw new Error("configuration sentinel");}'
    : scenario.startsWith('config-')
    ? 'import {value} from "./subject.mjs";'+(scenario === 'config-hit-limit-error'
        ? 'try{value();}catch{};if(globalThis.__stryker__.activeMutant !== undefined){'+
          'throw new Error("configuration sentinel");}' : 'value();') : '';
const configText='import {defineConfig} from '+JSON.stringify(configApi)+';'+configEffect+
    'export const config=defineConfig('+JSON.stringify(configuration)+');';
await writeFile('overkill.config.mjs',configText);
const runner = strykerPlugins[0].factory({overkill:{configPath:'overkill.config.mjs',
    freshState:scenario !== 'soft-reused',seed:'42'}},{[process.cwd()+'/subject.mjs']:{mutate:true}},logger);
process.report.excludeEnv=true;
process.report.excludeNetwork=true;
const sentinel=scenarios.includes('dispose')
    ? spawn(process.execPath,['--eval','setInterval(()=>{},1000)'],{stdio:'ignore'}) : null;
const sentinelClosed=sentinel === null ? Promise.resolve() : new Promise(resolve=>sentinel.once('close',resolve));
const children=()=>process.report.getReport().libuv.filter(handle=>
    handle.type === 'process' && handle.pid>0 && handle.pid !== sentinel?.pid);
if(observesTimeoutPhase){spawned.subscribe(observeChild);}
try {
    if(scenario === 'continued'){await runner.init();}
    const dryStarted=performance.now();
    const dry=await runner.dryRun({coverageAnalysis:batched ? 'perTest' : 'off',timeout:30000,disableBail:false});
    const dryMilliseconds=performance.now()-dryStarted;
    assert.equal(dry.status,'complete',JSON.stringify(dry));
    assert.ok(dry.tests.every(test=>test.status===TestStatus.Success),JSON.stringify(dry));
    if(batched){assert.equal(dry.tests.length,fixtures.length,JSON.stringify(dry));}
    for(const fixture of fixtures){
        await verifyTimeout(fixture,dry,dryMilliseconds);
        if(fixture.name==='collection'){await writeFile('case.test.mjs',caseModule);}
    }
    if(sentinel !== null){assert.equal(process.kill(sentinel.pid,0),true);}
} finally {
    if(observesTimeoutPhase){spawned.unsubscribe(observeChild);}
    try{await runner.dispose();}finally{sentinel?.kill('SIGKILL');await sentinelClosed;}
}
console.log('timeout passed');

function continuedInvocationDeadline(dryMilliseconds) {
    return Math.min(15000,Math.max(5000,Math.ceil(dryMilliseconds*2+1000)));
}

async function verifyTimeout({name:scenario,title,activeMutant},dry,dryMilliseconds) {
    if(scenario === 'collection') {await writeFile('case.test.mjs',blockInPhase(scenario));}
    const selection = {};
    if(batched){
        const test = dry.tests.find(test=>test.name==='timeouts > '+title);
        assert.ok(test,scenario);
        assert.deepEqual(dry.mutantCoverage.perTest[test.id],{[activeMutant.id]:1},scenario);
        selection.testFilter = [test.id];
    }
    const staticActivation = scenario === 'static-hit-limit' || scenario.startsWith('config-');
    const hitLimit = scenario.includes('hit-limit');
    const soft = scenario.includes('soft');
    const observedPhase = observedPhases.includes(scenario);
    const phaseDeadline = observedPhase ? Math.min(5000,Math.max(2300,Math.ceil(dryMilliseconds*1.6+800))) : 5000;
    const input={activeMutant,mutantActivation:staticActivation ? 'static' : 'runtime',
        reloadEnvironment:false,
        sandboxFileName:process.cwd()+'/subject.mjs',disableBail:scenario === 'continued',
        timeout:scenario === 'dispose' || scenario === 'hard' || soft || hitLimit ? 30000
            : scenario === 'continued' ? continuedInvocationDeadline(dryMilliseconds) : phaseDeadline,
        ...(hitLimit ? {hitLimit:0} : {}),...selection};
    const started=performance.now();
    const executing=runner.mutantRun(input);
    if(scenario === 'dispose') {
        while(children().length === 0){
            const settled=await Promise.race([executing.then(()=>true),setTimeout(10,false)]);
            assert.equal(settled,false,'disposal fixture did not start an owned invocation');
        }
        await runner.dispose();
    }
    const result=await executing;
    const deadline=scenario === 'hard' ? 1500 : input.timeout;
    assert.ok(performance.now()-started<deadline+10000,'invocation exceeded cleanup allowance');
    const expected=scenario === 'dispose' || scenario.endsWith('-error') ? 'error' : 'timeout';
    assert.equal(result.status,expected,JSON.stringify(result));
    if(observedPhase) {
        assert.ok(enteredPhases.delete(scenario),JSON.stringify({scenario,result,dryMilliseconds}));
        assert.ok(result.reason.includes('invocation exceeded its deadline'),result.reason);
    }
    if(scenario === 'dispose'){
        const denied=await runner.mutantRun(input);
        assert.equal(denied.status,'error',JSON.stringify(denied));
        assert.ok(denied.errorMessage.includes('disposed'),denied.errorMessage);
    }
    if(hitLimit && expected === 'timeout'){assert.ok(result.reason.includes('hit limit'),result.reason);}
    if(scenario === 'continued') {
        assert.ok(result.reason.includes(dry.tests[0].id),JSON.stringify(result));
        assert.ok(result.reason.includes('assertion'),result.reason);
    }
    if(scenario === 'hit-limit-error'){assert.ok(result.errorMessage.includes('cleanup sentinel'),result.errorMessage);}
    if(scenario === 'config-hit-limit-error'){assert.ok(result.errorMessage.includes('configuration sentinel'),
        result.errorMessage);}
    if(scenario === 'soft' || scenario === 'soft-reused'){
        assert.ok(result.reason.includes('deadlineMilliseconds: 1000'),result.reason);
    }
    if(scenario === 'case-soft'){
        assert.ok(result.reason.includes('deadlineMilliseconds: '+caseSoftMilliseconds),JSON.stringify(result));
    }
    if(scenario === 'body' || scenario === 'hard') {
        const repeated=await runner.dryRun({coverageAnalysis:batched?'perTest':'off',timeout:30000,disableBail:false});
        assert.equal(repeated.status,'complete',JSON.stringify(repeated));
        assert.deepEqual(repeated.tests.map(test=>test.id),dry.tests.map(test=>test.id));
        if(batched){assert.deepEqual(repeated.mutantCoverage,dry.mutantCoverage);}
    }
    assert.deepEqual(children(),[]);
}
`;
