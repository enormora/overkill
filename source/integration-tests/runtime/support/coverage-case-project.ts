import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestScope } from '@overkill-dev/test';
import { openTestWorkspace } from '../../../test-support/test-workspace.ts';

const fixtureRoot = new URL('../fixtures/', import.meta.url);
const engineModule = new URL('../../../packages/engine/engine.entry-point.ts', import.meta.url);

export async function createCoverageCaseProject(
    cleanup: TestScope['cleanup'],
    caseFile: string,
    sourceFile: string
): Promise<string> {
    const directory = await openTestWorkspace(cleanup);
    const source = await readFile(new URL(caseFile, fixtureRoot), 'utf8');
    const test = source.replace("'../../../packages/engine/engine.entry-point.ts'", function engineImport() {
        return JSON.stringify(engineModule.href);
    });
    await Promise.all([
        copyFile(new URL(sourceFile, fixtureRoot), join(directory, sourceFile)),
        writeFile(join(directory, caseFile), test)
    ]);
    return directory;
}
