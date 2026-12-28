import { withModuleLoadingScope } from '../../../module-loading-scope.ts';
import { createTestPlanFromTestFiles, execute } from '../../../packages/engine/engine.entry-point.ts';
import { isAuthoredFile, loadTestFile } from './authored-files.ts';
import { summarizeResult } from './test-run-summary.ts';

const hostModules: ReadonlyMap<string, string> = new Map([
    [ '@overkill-dev/test', '../../../packages/test/test.entry-point.ts' ],
    [ '@overkill-dev/test/resources', '../../../packages/test/resources.entry-point.ts' ]
]);

const [ file = '' ] = process.argv.slice(2);
if (!isAuthoredFile(file)) {
    throw new TypeError(`There is no authored file named "${file}".`);
}

const testFile = await withModuleLoadingScope({
    load(_url, nextLoad) {
        return nextLoad();
    },
    resolve(specifier, _parentUrl, nextResolve) {
        const source = hostModules.get(specifier);
        const resolved = nextResolve();
        return source === undefined
            ? resolved
            : { ...resolved, format: 'module-typescript', url: import.meta.resolve(source) };
    }
}, async function loadAuthoredTests() {
    return await loadTestFile(file);
});

const plan = createTestPlanFromTestFiles({
    files: [ testFile ],
    root: { annotations: {}, controls: {}, title: 'host' }
});
const { perTest } = await execute(plan);
process.stdout.write(JSON.stringify(perTest.map(summarizeResult)));
