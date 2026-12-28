#!/usr/bin/env -S node --permission-audit --allow-inspector --disable-warning=PERM0004
import type { CommandLineRunner } from '../run/command-line.entry-point.ts';
import { installNodePlatform } from '../../platform/install-node-platform.ts';
import { runOverkillCommandLine } from './command-line-runner.ts';

installNodePlatform();

const commandArgumentStartIndex = 2;

await runOverkillCommandLine({
    async writePreview(lines) {
        for (const line of lines) {
            await new Promise<void>(function deliver(resolve, reject) {
                process.stdout.write(`${line}\n`, function delivered(error) {
                    if (error === null || error === undefined) {
                        resolve();
                    } else {
                        reject(error);
                    }
                });
            });
        }
    },
    arguments: process.argv.slice(commandArgumentStartIndex),
    applyExitCode(exitCode) {
        process.exitCode = exitCode;
    },
    cwd: process.cwd(),
    async loadRunner(): Promise<CommandLineRunner> {
        const runnerModule = await import('../run/command-line.entry-point.ts');
        return runnerModule.createLazyNodeCommandLineRunner(async function loadDefaultEngine() {
            return await import('../engine/engine.entry-point.ts');
        });
    },
    stderr: process.stderr,
    stdout: process.stdout
});
