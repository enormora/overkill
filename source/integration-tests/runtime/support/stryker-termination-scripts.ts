export const terminationSubject = 'export function terminates(){return true;} export function control(){return true;}';

const terminationProject = `
import assert from 'node:assert/strict';
import { writeFile, readdir } from 'node:fs/promises';
import { channel } from 'node:diagnostics_channel';
const [adapter, engine, configApi, processModel, freshState, serializedOperations, phase, invocation, input, api] =
    process.argv.slice(1);
const effects = {
    'exit-zero': 'process.exit(0);',
    'exit-nonzero': 'process.exit(7);',
    abort: 'process.abort();',
    signal: 'process.kill(process.pid,"SIGKILL");'
};
const operations = serializedOperations.split(',');
const batched = operations.length > 1;
const groupedDry = invocation==='dry' && phase==='both';
assert.ok(operations.every(name=>Object.hasOwn(effects,name)));
if(batched && !groupedDry){assert.equal(invocation,'mutant');}
if(phase==='both'){
    assert.equal(operations.length%2,0);
}
const targets = operations.map((name,index)=>{
    const targetPhase = phase==='both' ? (index<operations.length/2?'collection':'body') : phase;
    return {name,phase:targetPhase,title:phase==='both'?targetPhase+':'+name:name};
});
const metadata = 'annotations:{},controls:{},definitionLocations:[{kind:"unknown"}]';
function terminationCase(title, body) {
    return 'createTestCase({'+metadata+',title:'+JSON.stringify(title)+',body(scope){'+
        body+'return scope.assert.collect();}})';
}
const header = 'import {createTestCase,createSuite} from '+JSON.stringify(engine)+';'+
    'import * as subject from "./subject.mjs";';
function terminationFile(target = targets[0]) {
    if(batched && !groupedDry){
        const initialization=[];
        const nodes=targets.map((target,index)=>{
            const effect='if(!subject.terminates'+index+'()){'+effects[target.name]+'}';
            const control='subject.control'+index+'()';
            if(target.phase==='collection'){
                initialization.push(effect+'const expected'+index+'='+control+';');
                return terminationCase(target.title,'scope.assert.true(expected'+index+');');
            }
            return terminationCase(target.title,effect+'scope.assert.true('+control+');');
        });
        return header+initialization.join('')+'export const testNode=createSuite({'+metadata+
            ',title:"termination cases",children:['+nodes.join(',')+']});';
    }
    const effect = invocation === 'dry' ? effects[target.name] : 'if(!subject.terminates()){'+effects[target.name]+'}';
    const control = groupedDry ? 'subject.control'+targets.indexOf(target)+'()' : 'subject.control()';
    const collection = target.phase === 'collection' ? effect+'const expected='+control+';' : '';
    const body = (target.phase === 'body' ? effect : '')+
        'scope.assert.true('+(target.phase === 'collection' ? 'expected' : control)+');';
    return header+collection+'export const testNode='+terminationCase('termination control',body)+';';
}
await writeFile('package.json', '{"type":"module"}');
await writeFile('case.test.mjs', terminationFile());
await writeFile('overkill.config.mjs', 'import {defineConfig} from '+JSON.stringify(configApi)+';'+
    'export const config=defineConfig('+JSON.stringify({profiles:{microtest:{testFamily:'microtest',
        files:{include:['case.test.mjs']},execution:{processModel,scheduling:'concurrent'},
        timeouts:{collectionMilliseconds:30000,softMilliseconds:30000,hardMilliseconds:60000}
    }}})+');');
const children = new Set();
const exits = [];
const spawned = channel('child_process');
function observeChild(message) {
    const child = message.process;
    children.add(child);
    child.once('exit', (code, signal) => exits.push({code, signal}));
    child.once('close', () => children.delete(child));
}
spawned.subscribe(observeChild);
async function assertReaped() {
    const closing=Promise.all(Array.from(children, child => new Promise(resolve => child.once('close', resolve))));
    let timer;
    try {
        await Promise.race([closing,new Promise((resolve,reject)=>{
            timer=setTimeout(()=>reject(new Error('Owned termination hosts did not close')),10000);
        })]);
    } finally {
        clearTimeout(timer);
        for(const child of children)child.kill('SIGKILL');
        await closing;
    }
    assert.equal(children.size, 0);
    assert.equal((await readdir('.')).includes('.overkill'), false);
}
`;

export const strykerTerminationScript = `${terminationProject}
if(phase==='both' && !groupedDry){assert.equal(freshState,'true');}
const {strykerPlugins} = await import(adapter);
const {TestStatus} = await import(api);
const mutants = JSON.parse(input);
assert.equal(mutants.length,operations.length*2);
const runner = strykerPlugins[0].factory({overkill:{configPath:'overkill.config.mjs',
    freshState:freshState === 'true',seed:'42'}},{[process.cwd()+'/subject.mjs']:{mutate:true}},{info(){}});
const dryOptions = {coverageAnalysis:'perTest',timeout:30000,disableBail:true};
const options = {activeMutant:mutants[0],mutantActivation:phase === 'collection' ? 'static' : 'runtime',
    reloadEnvironment:false,sandboxFileName:process.cwd()+'/subject.mjs',timeout:30000,disableBail:true};
try {
    if(invocation === 'dry') {
        if(groupedDry){
            await runner.init();
            await assertReaped();
        }
        for(const target of targets){await verifyDryTermination(target);}
    } else {
        const dry = await runner.dryRun(dryOptions);
        assert.equal(dry.status,'complete',JSON.stringify(dry));
        assert.equal(dry.tests.length,targets.length,JSON.stringify(dry));
        if(batched){verifyBatchedCoverage(dry);}
        for(const [index,target] of targets.entries()){
            await verifyTermination(target,index,dry);
        }
        await verifyRecovery(dry);
    }
} finally {
    await runner.dispose();
    await assertReaped();
    spawned.unsubscribe(observeChild);
}
console.log('termination passed');

async function verifyDryTermination(target) {
    if(groupedDry){await writeFile('case.test.mjs',terminationFile(target));}
    exits.length=0;
    const dry = await runner.dryRun(dryOptions);
    assert.equal(dry.status,'error',JSON.stringify(dry));
    assert.match(dry.errorMessage,/result|lifecycle|load|crash/i);
    assert.equal(Object.hasOwn(dry,'mutantCoverage'),false);
    const unavailable = await runner.mutantRun({
        ...options,mutantActivation:target.phase==='collection'?'static':'runtime'
    });
    assert.equal(unavailable.status,'error',JSON.stringify(unavailable));
    assert.ok(unavailable.errorMessage.includes('baseline is unavailable'),unavailable.errorMessage);
    if(groupedDry){
        await assertReaped();
        assertNativeExit(target.name);
    }
}

function mutantPair(index) {
    const terminates = batched ? mutants.find(mutant=>mutant.location.start.line===2*index) : mutants[0];
    const baseline = batched ? mutants.find(mutant=>mutant.location.start.line===2*index+1) : mutants[1];
    assert.ok(terminates && baseline,targets[index].title);
    return {terminates,baseline};
}

function findTerminationTest(dry,target) {
    const test = batched ? dry.tests.find(test=>test.name==='termination cases > '+target.title) : dry.tests[0];
    assert.ok(test,target.title);
    assert.equal(test.status,TestStatus.Success);
    return test;
}

function verifyBatchedCoverage(dry) {
    const coverage = {static:{},perTest:{}};
    for (const [index,target] of targets.entries()) {
        const {id} = findTerminationTest(dry,target);
        const {terminates,baseline} = mutantPair(index);
        const counts = {[terminates.id]:1,[baseline.id]:1};
        if (target.phase==='collection') Object.assign(coverage.static,counts);
        else coverage.perTest[id]=counts;
    }
    assert.deepEqual(dry.mutantCoverage,coverage);
}

function assertNativeExit(name) {
    const expected = name === 'abort' ? 'SIGABRT' : name === 'signal' ? 'SIGKILL' : null;
    const code = name === 'exit-nonzero' ? 7 : processModel === 'supervised-process' ? 0 : 1;
    assert.ok(exits.some(exit => expected === null
        ? exit.code === code && exit.signal === null
        : exit.signal === expected),JSON.stringify({name,exits}));
}

async function verifyTermination(target,index,dry) {
    const {name,phase:targetPhase} = target;
    const test = findTerminationTest(dry,target);
    const {terminates,baseline} = mutantPair(index);
    const selection = {...options,mutantActivation:targetPhase==='collection'?'static':'runtime',
        ...(batched && targetPhase==='body' ? {testFilter:[test.id]} : {})};
    exits.length=0;
    const failed = await runner.mutantRun({...selection,activeMutant:terminates});
    assert.equal(failed.status,'error',JSON.stringify({name,failed}));
    assert.match(failed.errorMessage,/result|lifecycle|load|crash/i);
    assert.equal(Object.hasOwn(failed,'killedBy'),false);
    assert.equal(Object.hasOwn(failed,'nrOfTests'),false);
    assertNativeExit(name);
    await assertReaped();
    const control = await runner.mutantRun({...selection,activeMutant:baseline});
    assert.equal(control.status,'killed',JSON.stringify({name,control}));
    assert.deepEqual(control.killedBy,[test.id]);
    assert.equal(control.nrOfTests,targetPhase==='collection'?targets.length:1);
    await assertReaped();
}

async function verifyRecovery(dry) {
    const repeated = await runner.dryRun(dryOptions);
    assert.equal(repeated.status,'complete',JSON.stringify(repeated));
    assert.deepEqual(repeated.tests.map(test=>test.id),dry.tests.map(test=>test.id));
    if(batched){
        assert.deepEqual(repeated.mutantCoverage,dry.mutantCoverage);
        await assertReaped();
    }
}
`;

export const strykerTerminationCampaignScript = `${terminationProject}
const {core,subject} = JSON.parse(input);
const expectedExits = {
    'exit-zero': /exit code 1\\b/i,
    'exit-nonzero': /exit code 7\\b/i,
    abort: /SIGABRT/,
    signal: /SIGKILL/
};
await writeFile('subject.mjs', subject);
const {Stryker} = await import(core);
const concurrency = batched ? 3 : 1;
const campaign = new Stryker({testRunner:'overkill',plugins:[adapter],mutate:['subject.mjs'],
    files:['package.json','subject.mjs','case.test.mjs','overkill.config.mjs'],testFiles:['case.test.mjs'],
    overkill:{configPath:'overkill.config.mjs',freshState:false,seed:'42'},
    mutator:{excludedMutations:['BlockStatement']},concurrency,maxTestRunnerReuse:100,
    reporters:[],logLevel:'off',fileLogLevel:'debug',timeoutMS:30000,dryRunTimeoutMinutes:1,
    coverageAnalysis:'perTest',cleanTempDir:true,tempDirName:'.stryker-tmp'});
try {
    if(invocation === 'dry') {
        await assert.rejects(campaign.runMutationTest(),{message:'Something went wrong in the initial test run'});
    } else {
        const results = await campaign.runMutationTest();
        const booleans = results.filter(result=>result.mutatorName === 'BooleanLiteral');
        assert.equal(booleans.length,2*operations.length,JSON.stringify(results));
        const byLine = batched
            ? booleans.toSorted((first,second)=>first.location.start.line-second.location.start.line)
            : booleans;
        const owners = new Set();
        for(const [index,{name,phase:targetPhase,title}] of targets.entries()){
            const [termination,control] = byLine.slice(2*index,2*index+2);
            assert.deepEqual([termination.status,control.status],['RuntimeError','Killed'],
                JSON.stringify({name,termination,control}));
            assert.match(termination.statusReason,expectedExits[name]);
            assert.equal(Object.hasOwn(termination,'killedBy'),false);
            assert.equal(control.killedBy.length,1);
            const [owner] = control.killedBy;
            if(batched){assert.deepEqual(JSON.parse(owner),['case.test.mjs',['termination cases'],title,null]);}
            if(batched && targetPhase==='collection'){
                assert.equal(termination.static,true);
                assert.equal(control.static,true);
                assert.deepEqual(termination.coveredBy,[]);
                assert.deepEqual(control.coveredBy,[]);
                assert.ok(control.testsCompleted>=1 && control.testsCompleted<=operations.length);
            } else if(batched){
                assert.equal(control.testsCompleted,1);
                assert.deepEqual(termination.coveredBy,[owner]);
                assert.deepEqual(control.coveredBy,[owner]);
            } else {
                assert.equal(control.testsCompleted,1);
            }
            owners.add(owner);
        }
        assert.equal(owners.size,operations.length);
    }
} finally {
    await assertReaped();
    spawned.unsubscribe(observeChild);
}
console.log('termination passed');
`;
