export const strykerCatalogScript = `
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const {TestStatus} = await import(process.argv[7]);
const { strykerPlugins } = await import(process.argv[1]);
const [engine, configApi, processModel, freshState, serializedRestrictions] = process.argv.slice(2);
const projectParent = process.cwd();
for (const restriction of JSON.parse(serializedRestrictions)) {
    const project = join(projectParent, restriction);
    await mkdir(project);
    process.chdir(project);
    try {
        await verifyCatalog(restriction);
    } finally {
        process.chdir(projectParent);
    }
    console.log(restriction + ' passed');
}

async function verifyCatalog(restriction) {
    const metadata = "annotations:{},controls:{},definitionLocations:[{kind:'unknown'}]";
    const prelude = 'import { createSuite, createTestCase, createSkippedTestCase } from ' +
        JSON.stringify(engine) + ';';
    const body = "scope => { scope.assert.true(true); return scope.assert.collect(); }";
    const ordinary = prelude + 'export const testNode = createTestCase({' + metadata +
        ",title:'original',body:" + body + '});';
    const other = prelude + 'export const testNode = createSuite({' + metadata +
        ",title:'other',children:[createTestCase({" + metadata + ",title:'existing',body:" + body + '})]});';
    await writeFile('package.json', '{"type":"module"}');
    await writeFile('case.test.mjs', ordinary);
    await writeFile('other.test.mjs', other);
    await writeFile('subject.mjs', 'export const value = true;');
    await writeFile('overkill.config.mjs', 'import { defineConfig } from ' + JSON.stringify(configApi) + ';' +
        'export const config = defineConfig(' + JSON.stringify({profiles:{microtest:{
            testFamily:'microtest',files:{include:['case.test.mjs','other.test.mjs']},
            execution:{processModel,scheduling:'concurrent'},timeouts:{collectionMilliseconds:30000}
        }}}) + ');');
    const runner = strykerPlugins[0].factory({overkill:{
        configPath:'overkill.config.mjs',freshState:freshState === 'true',seed:'42'
    }}, {[process.cwd()+'/subject.mjs']:{mutate:true}}, {info(){}});
    const options = {activeMutant:{id:'mutant',fileName:'subject.mjs',mutatorName:'BooleanLiteral',replacement:'false',
        location:{start:{line:0,column:0},end:{line:0,column:4}}},mutantActivation:'runtime',
        reloadEnvironment:false,sandboxFileName:process.cwd()+'/subject.mjs',timeout:30000,disableBail:true};
    const listed = restriction === 'listed-files';
    const dryOptions = {coverageAnalysis:'perTest',timeout:30000,disableBail:true,
        ...(listed ? {testFiles:['case.test.mjs']} : {})};
    if (restriction === 'skips') {
        for (const file of ['case.test.mjs','other.test.mjs']) await writeFile(file,
            prelude + 'export const testNode = createSkippedTestCase({' + metadata +
                ",title:'skipped',reason:'intentional'});");
    }
    const recollects = processModel === 'supervised-process' || freshState === 'true';
    try {
        const dry = await runner.dryRun(dryOptions);
        assert.equal(dry.status,'complete',JSON.stringify(dry));
        assert.equal(dry.tests.length,listed ? 1 : 2);
        if (restriction === 'skips') {
            assert.ok(dry.tests.every(test => test.status === TestStatus.Skipped));
            const result = await runner.mutantRun(options);
            assert.equal(result.status,'error',JSON.stringify(result));
            assert.ok(result.errorMessage.includes('no runnable tests'),result.errorMessage);
        } else {
            assert.equal((await runner.dryRun(dryOptions)).status,'complete');
            for (const changed of [{...dryOptions,testFiles:[listed ? 'other.test.mjs' : 'case.test.mjs']},
                {...dryOptions,coverageAnalysis:'off'}]) {
                const result = await runner.dryRun(changed);
                assert.equal(result.status,'error',JSON.stringify(result));
                assert.ok(result.errorMessage.includes('original campaign selection or coverage mode'),
                    result.errorMessage);
            }
            const added = other.replace('children:[',
                'children:[createTestCase({' + metadata + ",title:'added',body:" + body + '}),');
            await writeFile('other.test.mjs',added);
            if (listed) {
                await verifyListedCatalog(dry);
            } else {
                await verifyFullCatalog();
            }
        }
    } finally { await runner.dispose(); }

    async function verifyListedCatalog(dry) {
        assert.equal(dry.tests[0].name,'original');
        const unchanged = await runner.mutantRun(options);
        assert.equal(unchanged.status,'survived',JSON.stringify(unchanged));
        assert.equal(unchanged.nrOfTests,1);
        await writeFile('case.test.mjs',ordinary.replace("title:'original'","title:'renamed'"));
        const changed = await runner.mutantRun(options);
        assert.equal(changed.status,recollects ? 'error' : 'survived',JSON.stringify(changed));
        if (recollects) assert.ok(changed.errorMessage.includes('catalog changed'),changed.errorMessage);
        await writeFile('case.test.mjs',ordinary);
        const restored = await runner.mutantRun(options);
        assert.equal(restored.status,'survived',JSON.stringify(restored));
        assert.equal(restored.nrOfTests,1);
    }

    async function verifyFullCatalog() {
        const grown = await runner.mutantRun(options);
        assert.equal(grown.status,recollects ? 'error' : 'survived',JSON.stringify(grown));
        if (recollects) assert.ok(grown.errorMessage.includes('catalog changed'),grown.errorMessage);
        const repeated = await runner.dryRun(dryOptions);
        assert.equal(repeated.status,recollects ? 'error' : 'complete',JSON.stringify(repeated));
        if (recollects) assert.ok(repeated.errorMessage.includes('catalog changed'),repeated.errorMessage);
        await writeFile('other.test.mjs',other);
        for (const changed of [ordinary.replace("title:'original'","title:'renamed'"),
            ordinary.replace('annotations:{}',"annotations:{tags:['changed']}"),
            ordinary.replace('controls:{}','controls:{timeoutMilliseconds:1}'),
            prelude + 'export const testNode = createSkippedTestCase({' + metadata +
                ",title:'original',reason:'changed'});"]) {
            await writeFile('case.test.mjs',changed);
            const result = await runner.mutantRun(options);
            assert.equal(result.status,recollects ? 'error' : 'survived',JSON.stringify(result));
            if (recollects) assert.ok(result.errorMessage.includes('catalog changed'),result.errorMessage);
        }
        await writeFile('case.test.mjs', prelude + 'throw new Error("collection failed");');
        const failedCollection = await runner.mutantRun(options);
        assert.equal(failedCollection.status,recollects ? 'error' : 'survived',JSON.stringify(failedCollection));
        if (recollects) {
            const repeatedFailure = await runner.dryRun(dryOptions);
            assert.equal(repeatedFailure.status,'error',JSON.stringify(repeatedFailure));
        }
        await writeFile('case.test.mjs',ordinary);
        const restored = await runner.mutantRun(options);
        assert.equal(restored.status,'survived',JSON.stringify(restored));
        assert.equal(restored.nrOfTests,2);
    }
}
`;
