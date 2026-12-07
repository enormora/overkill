export const strykerCoverageScript = `
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
const { strykerPlugins } = await import(process.argv[2]);
const [engine, configApi, processModel, freshState, coverageAnalysis] = process.argv.slice(3);
const checkReload = processModel === 'supervised-process' && freshState === 'true' && coverageAnalysis === 'perTest';
const suiteTitle = checkReload ? 'structural > suite / ../../../../segment' : 'coverage';
const titleSuffix = checkReload ? 'x'.repeat(32768) : '';
const cleanupCaseSource = checkReload
    ? "if (title !== 'unrelated') scope.cleanup(async () => { await Promise.resolve(); value(); });"
    : "";
const logger = { info() {}, debug() {}, isDebugEnabled: () => false };
await writeFile('package.json', '{"type":"module"}');
await writeFile('case.test.mjs',
    'import { createSuite, createTestCase } from ' + JSON.stringify(engine) + ';' +
    "import { value } from './subject.mjs';" +
    "const metadata = { annotations: {}, controls: {}, definitionLocations: [{kind:'unknown'}] };" +
    "export const testNode = createSuite({...metadata, title:" + JSON.stringify(suiteTitle) + ", children:" +
    "['first', 'second', 'unrelated'].map(title => createTestCase({...metadata," +
    "title: title === 'unrelated' ? title : title + " + JSON.stringify(titleSuffix) + ", body(scope) {" +
    cleanupCaseSource +
    "scope.assert.equal(title === 'unrelated' ? true : value(), true); return scope.assert.collect(); }}))});");
await writeFile('overkill.config.mjs',
    'import { defineConfig } from ' + JSON.stringify(configApi) + ';' +
    'export const config = defineConfig(' + JSON.stringify({ profiles: { microtest: {
        testFamily: 'microtest', files: { include: ['case.test.mjs'] },
        execution: { processModel, scheduling: 'concurrent' },
        timeouts: { collectionMilliseconds: 30000 }
    } } }) + ');');
const runner = strykerPlugins[0].factory({ overkill: {
    configPath: 'overkill.config.mjs', freshState: freshState === 'true', seed: '42'
} }, {
    [process.cwd() + '/subject.mjs']: { mutate: true },
    [process.cwd() + '/case.test.mjs']: { mutate: false }
}, logger);
try {
    if (checkReload) {
        assert.deepEqual(await runner.capabilities(), { reloadEnvironment: true });
        await runner.init();
        assert.deepEqual(await runner.capabilities(), { reloadEnvironment: true });
    }
    const dry = await runner.dryRun({ coverageAnalysis, timeout: 30000, disableBail: true });
    assert.equal(dry.status, 'complete', JSON.stringify(dry));
    assert.equal(dry.tests.length, 3);
    const mutants = JSON.parse(process.argv[1]);
    assert.equal(mutants.length, 3);
    const [covered, uncovered, initial] = mutants;
    const ids = dry.tests.filter(test => !test.name.endsWith('unrelated')).map(test => test.id);
    if (checkReload) {
        const expectedIds = ['first' + titleSuffix, 'second' + titleSuffix, 'unrelated'].map(
            title => JSON.stringify(['case.test.mjs', [suiteTitle], title, null])
        );
        assert.deepEqual(new Set(dry.tests.map(test => test.id)), new Set(expectedIds));
    }
    if (coverageAnalysis === 'perTest') {
        assert.deepEqual(dry.mutantCoverage.static, { [initial.id]: 1 });
        assert.deepEqual(Object.keys(dry.mutantCoverage.perTest).sort(), ids.toSorted());
        const hitsPerCase = checkReload ? 2 : 1;
        assert.deepEqual(Object.values(dry.mutantCoverage.perTest).map(counts => counts[covered.id]),
            [hitsPerCase, hitsPerCase]);
    } else if (coverageAnalysis === 'all') {
        assert.deepEqual(dry.mutantCoverage, { static: { [covered.id]: 2, [initial.id]: 1 }, perTest: {} });
    } else {
        assert.equal(Object.hasOwn(dry, 'mutantCoverage'), false);
    }
    const originalCoverage = structuredClone(dry.mutantCoverage);
    if (dry.mutantCoverage) dry.mutantCoverage.static[initial.id] = 999;
    const repeated = await runner.dryRun({ coverageAnalysis, timeout: 30000, disableBail: true });
    assert.equal(repeated.status, 'complete', JSON.stringify(repeated));
    assert.deepEqual(repeated.mutantCoverage, originalCoverage);
    const options = { activeMutant: covered, mutantActivation: 'runtime', reloadEnvironment: false,
        sandboxFileName: process.cwd() + '/subject.mjs', timeout: 30000, disableBail: true };
    if (checkReload) {
        await verifyReloads(options, ids);
    }
    const narrowed = await runner.mutantRun({ ...options, testFilter: ids });
    assert.equal(narrowed.status, 'killed', JSON.stringify(narrowed));
    assert.equal(narrowed.nrOfTests, coverageAnalysis === 'perTest' ? 2 : 3);
    for (const testFilter of [[ids[0]], [dry.tests.find(test => test.name.endsWith('unrelated')).id]]) {
        const fallback = await runner.mutantRun({ ...options, testFilter });
        assert.equal(fallback.status, 'killed', JSON.stringify(fallback));
        assert.equal(fallback.nrOfTests, 3);
        assert.equal(fallback.killedBy.length, 2);
    }
    const uncertain = await runner.mutantRun({ ...options, activeMutant: uncovered, testFilter: [ids[0]] });
    assert.equal(uncertain.status, 'survived', JSON.stringify(uncertain));
    assert.equal(uncertain.nrOfTests, 3);
    for (const testFilter of [[], ['unknown'], [ids[0], ids[0]]]) {
        const invalid = await runner.mutantRun({ ...options, testFilter });
        assert.equal(invalid.status, 'error', JSON.stringify(invalid));
    }
    if (checkReload) {
        await verifyCatalogDrift(options, ids[1]);
        assert.equal((await readdir('.')).includes('.overkill'), false);
    }
} finally {
    await runner.dispose();
}
console.log('coverage passed');

async function verifyReloads(options, ids) {
    const selected = await runner.mutantRun({ ...options, disableBail: false, testFilter: [ids[0]] });
    assert.equal(selected.status, 'killed', JSON.stringify(selected));
    assert.equal(selected.nrOfTests, 1);
    for (const mutantActivation of ['runtime', 'static']) {
        const reloaded = await runner.mutantRun({ ...options, mutantActivation, reloadEnvironment: true });
        assert.equal(reloaded.status, 'killed', JSON.stringify(reloaded));
    }
    const afterStatic = await runner.mutantRun(options);
    assert.equal(afterStatic.status, 'killed', JSON.stringify(afterStatic));
    assert.equal(afterStatic.nrOfTests, 3);
    assert.deepEqual(afterStatic.killedBy.toSorted(), ids.toSorted());
}

async function verifyCatalogDrift(options, retainedId) {
    const authored = await readFile('case.test.mjs', 'utf8');
    await writeFile('case.test.mjs', authored.replace("'first'", "'changed'"));
    try {
        const drifted = await runner.mutantRun({ ...options, testFilter: [retainedId] });
        assert.equal(drifted.status, 'error', JSON.stringify(drifted));
        assert.match(drifted.errorMessage, /catalog|selection/i);
    } finally {
        await writeFile('case.test.mjs', authored);
    }
}
`;
