#!/usr/bin/env -S node --permission-audit --allow-inspector --disable-warning=PERM0004
import type { CommandLineRunner } from '../run/command-line.entry-point.ts';
import { runOverkillCommandLine } from './command-line-runner.ts';

const commandArgumentStartIndex = 2;
const cwd = process.cwd();
const lifetime = new DisposableStack();

try {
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
        cwd,
        async loadRunner(): Promise<CommandLineRunner> {
            const { openCommandLineRunner } = await import('../run/command-line.entry-point.ts');
            return await openCommandLineRunner(cwd, lifetime);
        },
        stderr: process.stderr,
        stdout: process.stdout
    });
} finally {
    lifetime.dispose();
}
