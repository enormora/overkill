import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageMetadata } from '../package-version.ts';
import {
    childProcessEntryPointUrl
} from './child-process-roles.ts';
import {
    runFileSystem
} from './node-run-dependencies.entry-point.ts';
import {
    createSupervisedChildProcessStarter
} from './supervised-child-process.ts';
import { forkSupervisedChildProcess } from './supervised-child-process-fork.ts';
import {
    createWorkerPoolHostProcessStarter
} from './worker-pool-host-process-starter.ts';

const childProcessEntryPoint = fileURLToPath(childProcessEntryPointUrl);
const childPackage = await packageMetadata(childProcessEntryPointUrl);
const childPackageRoot = childPackage?.directory ?? dirname(dirname(childProcessEntryPoint));

export const startSupervisedChild = createSupervisedChildProcessStarter({
    childPackageRoot,
    childProcessEntryPoint,
    fork: forkSupervisedChildProcess,
    realpath: runFileSystem.realpath,
    resolveTypeScriptBootstrapRead: runFileSystem.resolveTypeScriptBootstrapRead
});

export const startWorkerPoolHost = createWorkerPoolHostProcessStarter({
    childProcessEntryPoint,
    fork: forkSupervisedChildProcess
});
