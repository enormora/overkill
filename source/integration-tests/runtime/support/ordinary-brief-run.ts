import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { inHistoryProject } from '../../../test-support/history-cli-fixture.ts';
import { defineOutputRenderer } from '../../../packages/engine/engine.entry-point.ts';
import { createBriefReporter } from '../../../packages/reporter-brief/reporter-brief.entry-point.ts';
import {
    inspectRun,
    normalizeConfig,
    orchestrator,
    type RunInspection,
    type RunnerResult
} from '../../../packages/run/run.entry-point.ts';
import { readRecordedRunId, writeMixedFailureProject } from '../../../test-support/history-show-fixture.ts';
import { defaultRunRequest } from '../../../test-support/run-command-factory.ts';

type OrdinaryBriefRun = Pick<RunnerResult, 'artifacts' | 'processUsage'> & {
    readonly files: readonly string[];
    readonly inspection: RunInspection;
    readonly output: string;
    readonly precise: RunnerResult['timings']['precise'];
    readonly runId: string;
};

async function runOrdinaryBrief(
    cwd: string,
    runtimeStateDir: string,
    writeLine: (line: string) => void
): Promise<RunnerResult> {
    return await orchestrator.run({
        cwd,
        config: normalizeConfig({
            runtimeStateDir,
            profiles: { microtest: { testFamily: 'microtest', timeouts: { collectionMilliseconds: 60_000 } } },
            reporters: [ createBriefReporter() ],
            outputRenderer: defineOutputRenderer(function captureBriefOutput() {
                return {
                    render(intent) {
                        writeLine(intent.text);
                        return '';
                    }
                };
            })
        }),
        engine: { kind: 'default' },
        request: defaultRunRequest({ paths: [ 'example.ts' ] })
    });
}

export async function readOrdinaryBriefRun(): Promise<OrdinaryBriefRun> {
    return await inHistoryProject(async function observeBriefRun(cwd) {
        await writeMixedFailureProject(cwd);
        const runtimeStateDir = join(cwd, '.overkill');
        const lines: string[] = [];
        const { artifacts, processUsage, timings } = await runOrdinaryBrief(
            cwd,
            runtimeStateDir,
            function retain(line) {
                lines.push(line);
            }
        );
        const runId = await readRecordedRunId(cwd);
        const inspection = await inspectRun({ runtimeStateDir, runId });
        const files = await readdir(runtimeStateDir, { recursive: true });
        return {
            artifacts,
            files: files.toSorted(function alphabetical(left, right) {
                return left.localeCompare(right);
            }),
            inspection,
            output: lines.join('\n'),
            precise: timings.precise,
            processUsage,
            runId
        };
    });
}
