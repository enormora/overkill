import { once } from 'node:events';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { inspectStorePath } from '../run/project-store-location.ts';
import { listRecordedRuns, recordedTests, writeProjectWithPolicy } from './linked-worktree-project.ts';
import { startCheckoutOverkillBinary } from './overkill-command-fixture.ts';

const executionMarker = 'executing';

async function writeUnfinishedProject(cwd: string): Promise<void> {
    await writeProjectWithPolicy(cwd, {});
    const testFile = join(cwd, 'example.ts');
    const failing = await readFile(testFile, 'utf8');
    await writeFile(
        testFile,
        [
            "import { writeFileSync } from 'node:fs';",
            failing.replace('function fail(scope) {', function suspendExecution() {
                return `async function fail(scope) {
    writeFileSync(new URL('./${executionMarker}', import.meta.url), '');
    await new Promise(() => {});`;
            })
        ]
            .join('\n')
    );
    await appendFile(
        join(cwd, 'overkill.config.js'),
        `config.profiles.unit.timeouts = {
    collectionMilliseconds: 10000,
    softMilliseconds: 60000,
    hardMilliseconds: 60000
};
`
    );
}

const maximumPolls = 600;
const pollMilliseconds = 50;
const processTimeoutMilliseconds = 60_000;

async function awaitTestExecution(cwd: string): Promise<void> {
    for (let attempt = 0; attempt < maximumPolls; attempt += 1) {
        if (await inspectStorePath(join(cwd, executionMarker)) !== null) {
            return;
        }
        await wait(pollMilliseconds);
    }
    throw new Error('The unfinished run did not start.');
}

async function identifyUnfinishedRun(cwd: string): Promise<string> {
    await awaitTestExecution(cwd);
    const [ unfinished ] = await listRecordedRuns(cwd, 'checkout');
    if (unfinished === undefined) {
        throw new Error('Expected a recorded run.');
    }
    return unfinished.id;
}

export async function duringUnfinishedRun<Result>(
    cwd: string,
    operation: (id: string) => Promise<Result>
): Promise<Result> {
    await writeUnfinishedProject(cwd);
    const child = startCheckoutOverkillBinary(recordedTests, { cwd }, processTimeoutMilliseconds);
    const closed = once(child, 'close');
    try {
        return await operation(await identifyUnfinishedRun(cwd));
    } finally {
        child.kill('SIGKILL');
        await closed;
    }
}

export async function killRunBeforeCompletion(cwd: string): Promise<string> {
    return await duringUnfinishedRun(cwd, async function identifyRun(id) {
        return id;
    });
}
