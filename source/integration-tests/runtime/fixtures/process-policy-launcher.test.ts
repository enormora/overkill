import { extname, join } from 'node:path';
import { orchestrator } from '../../../run/run-orchestrator.entry-point.ts';
import {
    defaultMicrotestProfile,
    defaultRunConfig,
    defaultRunRequest,
    isolatedRunStateDirectory
} from '../../../test-support/run-command-factory.ts';

const [ , , operation, processModel ] = process.argv;
if (processModel !== 'in-process' && processModel !== 'supervised-process') {
    throw new Error('Expected process model.');
}
const result = await orchestrator.run({
    config: defaultRunConfig({
        runtimeStateDir: isolatedRunStateDirectory(),
        profiles: {
            microtest: defaultMicrotestProfile({
                execution: { processModel, scheduling: 'serial', maxConcurrency: 1 },
                timeouts: { collectionMilliseconds: 15_000, hardMilliseconds: 5000, softMilliseconds: 4000 }
            })
        },
        reporters: []
    }),
    cwd: process.cwd(),
    engine: { kind: 'default' },
    request: defaultRunRequest({
        order: 'lexical',
        paths: [ join(import.meta.dirname, `process-${operation}-policy.test${extname(import.meta.filename)}`) ]
    })
});
process.stdout.write(JSON.stringify(result));
