export const failedDryRunScenarios = [ 'cleanup', 'timeout' ] as const;
export const structuredDryRunScenarios = [ ...failedDryRunScenarios, 'mixed' ] as const;

export const strykerDryRunScript = `
import assert from 'node:assert/strict';
import { writeFile, access } from 'node:fs/promises';
const [adapter, engine, configApi, processModel, freshState, campaign, api] = process.argv.slice(1);
const {strykerPlugins} = await import(adapter);
const {TestStatus} = await import(api);
const direct = campaign === 'none';
const scenarios = direct ? ${JSON.stringify(structuredDryRunScenarios)} : ${JSON.stringify(failedDryRunScenarios)};
const metadata = "annotations:{},controls:{},definitionLocations:[{kind:'unknown'}]";
const prelude = 'import {createSuite,createTestCase,createSkippedTestCase} from ' + JSON.stringify(engine) + ';';
const passing = "scope => {scope.assert.true(true);return scope.assert.collect();}";
const failing = "scope => {scope.assert.true(false);return scope.assert.collect();}";
const cleanup = "scope => {scope.cleanup(() => {throw new Error('cleanup sentinel');});" +
    "scope.assert.true(false);return scope.assert.collect();}";
const timeout = "async scope => {await new Promise(resolve => " +
    "scope.signal.addEventListener('abort',resolve,{once:true}));" +
    "scope.assert.true(true);return scope.assert.collect();}";
function testFile(scenario) {
    return scenario+'.test.mjs';
}
function dryCaseNodes(scenario) {
    if (scenario === 'mixed') {
        return ["createTestCase({"+metadata+",title:'passes',body:"+passing+"})",
            "createTestCase({"+metadata+",title:'fails',body:"+failing+"})",
            "createSkippedTestCase({"+metadata+",title:'skips',reason:'intentional'})",
            "createTestCase({"+metadata+",title:'after failure',body:"+passing+"})"];
    }
    const controls = direct && scenario === 'timeout' ? '{timeoutMilliseconds:10}' : '{}';
    const body = scenario === 'cleanup' ? cleanup : timeout;
    return ["createTestCase({annotations:{},definitionLocations:[{kind:'unknown'}],controls:"+
        controls+",title:'affected case',body:"+body+"})"];
}
await writeFile('package.json','{"type":"module"}');
await writeFile('subject.mjs','export const value = true;');
for (const name of scenarios) {
    await writeFile(testFile(name),prelude+'export const testNode=createSuite({'+metadata+
        ",title:'dry suite',children:["+dryCaseNodes(name).join(',')+']});');
}
if (!direct) {
    const {Stryker} = await import(campaign);
    for (const name of scenarios) {
        await verifyFailedCampaign(Stryker,name);
    }
} else {
    await writeConfiguration('overkill.config.mjs',scenarios.map(testFile),30000);
    const runner = strykerPlugins[0].factory({overkill:{configPath:'overkill.config.mjs',
        freshState:freshState === 'true',seed:'42'}},
        {[process.cwd()+'/subject.mjs']:{mutate:true}},{info(){}});
    try {
        for (const name of scenarios) {
            const file = testFile(name);
            const result = await runner.dryRun({
                coverageAnalysis:'off',timeout:30000,disableBail:false,testFiles:[file]
            });
            if (name === 'mixed') {
                verifyMixedDryRun(result,file);
            } else {
                await verifyFailedDryRun(runner,result,name,file);
            }
        }
    } finally {await runner.dispose();}
}
console.log('dry run passed');

async function writeConfiguration(file,include,softMilliseconds) {
    await writeFile(file,'import {defineConfig} from '+JSON.stringify(configApi)+';'+
        'export const config=defineConfig('+JSON.stringify({profiles:{microtest:{testFamily:'microtest',
            files:{include},execution:{processModel,scheduling:'concurrent'},
            timeouts:{collectionMilliseconds:30000,softMilliseconds,hardMilliseconds:60000}}}})+');');
}

async function verifyFailedCampaign(Stryker,scenario) {
    const configPath = 'overkill.'+scenario+'.config.mjs';
    const caseFile = testFile(scenario);
    const score = 'mutation-score-'+scenario+'.json';
    await writeConfiguration(configPath,[caseFile],scenario === 'timeout' ? 10 : 30000);
    await assert.rejects(new Stryker({testRunner:'overkill',plugins:[adapter],
        mutate:['subject.mjs'],testFiles:[caseFile],files:['package.json','subject.mjs',caseFile,configPath],
        overkill:{configPath,freshState:freshState === 'true',seed:'42'},
        concurrency:1,reporters:['json'],jsonReporter:{fileName:score},logLevel:'off',
        coverageAnalysis:'off',dryRunTimeoutMinutes:1,cleanTempDir:true,tempDirName:'.stryker-tmp-'+scenario
    }).runMutationTest(),/Something went wrong in the initial test run/);
    await assert.rejects(access(score),{code:'ENOENT'});
}

function verifyMixedDryRun(result,file) {
    assert.equal(result.status,'complete',JSON.stringify(result));
    assert.equal(result.tests.length,4);
    const statuses = Object.fromEntries(result.tests.map(test => [test.name,test.status]));
    assert.deepEqual(statuses,{'dry suite > passes':TestStatus.Success,'dry suite > fails':TestStatus.Failed,
        'dry suite > skips':TestStatus.Skipped,'dry suite > after failure':TestStatus.Success});
    for (const test of result.tests) {
        assert.equal(test.id,JSON.stringify([file,['dry suite'],test.name.slice('dry suite > '.length),null]));
        assert.equal(test.fileName,file);
        assert.equal(Number.isFinite(test.timeSpentMs),true);
        assert.ok(test.timeSpentMs >= 0);
    }
    const {failureMessage} = result.tests.find(test => test.status === TestStatus.Failed);
    assert.ok(failureMessage.includes('assertion'),failureMessage);
}

async function verifyFailedDryRun(runner,result,scenario,file) {
    assert.equal(result.status,scenario === 'cleanup' ? 'error' : 'timeout',JSON.stringify(result));
    assert.equal(Object.hasOwn(result,'tests'),false);
    assert.equal(Object.hasOwn(result,'mutantCoverage'),false);
    if (scenario === 'cleanup') {
        assert.ok(result.errorMessage.includes('cleanup sentinel'),result.errorMessage);
        assert.ok(result.errorMessage.includes('assertion'),result.errorMessage);
        assert.ok(result.errorMessage.includes(JSON.stringify([file,['dry suite'],'affected case',null])));
    } else {
        assert.equal(result.reason,'Dry run exceeded its deadline or test timeout.');
    }
    const mutant = await runner.mutantRun({activeMutant:{id:'0',fileName:'subject.mjs',
        mutatorName:'BooleanLiteral',replacement:'false',
        location:{start:{line:0,column:0},end:{line:0,column:4}}},mutantActivation:'runtime',
        reloadEnvironment:false,sandboxFileName:process.cwd()+'/subject.mjs',
        timeout:30000,disableBail:true});
    assert.equal(mutant.status,'error',JSON.stringify(mutant));
    assert.ok(mutant.errorMessage.includes('baseline is unavailable'),mutant.errorMessage);
}
`;
