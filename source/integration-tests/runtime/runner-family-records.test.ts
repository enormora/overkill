import path from 'node:path';
import {
    type CompositeAssertionReturn,
    type CompositeCheckBuilder,
    defineCompositeAssertion
} from '@overkill-dev/test/assert';

import { table, type TestScope, suite } from '@overkill-dev/test';

import type { ReplayRunRecord } from '../../run/replay-record-types.ts';
import {
    createReplayProject,
    writeReplayCase,
    checkoutReplayPassingCase,
    replayRecords,
    type ReplayProject
} from '../../test-support/replay-project-fixture.ts';
import {
    defineFamilyFixture,
    familyFixtureEngineUrl,
    importedFamilyRunner as orchestrator,
    loadFamilyFixture,
    resolveFamilyFixtureUrl
} from './support/imported-family-fixture.ts';

type ProcessModel = 'in-process' | 'supervised-process' | 'worker-pool';
const family = await loadFamilyFixture('imported-runtime-family');
const configuredFamily = defineFamilyFixture({ ...family, module: null });
const commonPolicy = {
    settings: null,
    files: { include: [ 'case.test.ts' ] as const },
    timeouts: { collectionMilliseconds: 60_000, softMilliseconds: 60_000, hardMilliseconds: 60_000 }
};

async function configuredFamilyProject(
    cleanup: TestScope['cleanup'],
    processModel: ProcessModel
): Promise<ReplayProject> {
    const policy = { ...commonPolicy, execution: { processModel, scheduling: 'serial' as const } };
    const familyUrl = resolveFamilyFixtureUrl('imported-runtime-family').href;
    const policySource = JSON.stringify(policy);
    const project = await createReplayProject(
        cleanup,
        { ...policy, testFamily: configuredFamily },
        function render(config) {
            return `import {defineTestFamily} from ${JSON.stringify(familyFixtureEngineUrl)};
import {family as definition} from ${JSON.stringify(familyUrl)};
const family=defineTestFamily({...definition,module:null});
export const config={...${config},profiles:{cases:{...${policySource},testFamily:family}}};`;
        }
    );
    await writeReplayCase(project, checkoutReplayPassingCase('family case', true));
    return project;
}

const familyRecordChecks = function (
    check: CompositeCheckBuilder<'assert'>,
    record: ReplayRunRecord
): CompositeAssertionReturn<'assert'> {
    return check.group([
        check.equal(record.version, 3),
        check.equal(record.facts.implementations, null),
        check.equal(record.replayPlan.implementations, null),
        check.equal(record.facts.family?.id, family.id),
        check.equal(record.facts.family?.version, '1'),
        check.equal(JSON.stringify(record.facts.family?.collection), '{"selected":2}'),
        check.equal(record.replayPlan.family?.definition.source.kind, 'config-file')
    ]);
};

const assertFamilyReplay = defineCompositeAssertion({
    name: 'family replay',
    async assert(check, project: ReplayProject) {
        const [ record ] = await replayRecords(project);
        if (record === undefined) {
            return check.defined(record);
        }
        const initialChecks = check.group([
            check.defined(record),
            familyRecordChecks(check.annotated('family record'), record)
        ]);
        const replay = await orchestrator.replay({
            diagnosticVolume: null,
            cwd: project.cwd,
            config: project.command.config,
            runId: record.id,
            debug: { mode: 'off', selectors: [] },
            signal: null
        });
        return check.group([
            initialChecks,
            check.equal(replay.status, 'passed'),
            check.equal(replay.summary.passed, 2),
            check.deepEqual(replay.runnerErrors, [])
        ]);
    }
});

export const testNode = suite(
    'imported family records',
    [ table({
        title: 'records and reproduces config-only family variants',
        cases: [ 'in-process', 'supervised-process', 'worker-pool' ] as const,
        caseTitle(processModel) {
            return `records and reproduces config-only family variants through ${processModel}`;
        },
        async test(scope) {
            const processModel = scope.parameters;

            const project = await configuredFamilyProject(scope.cleanup, processModel);
            const configPath = path.join(project.cwd, 'overkill.config.ts');
            const original = await orchestrator.run({
                kind: 'configured',
                command: project.command,
                source: { kind: 'config-file', request: { cwd: project.cwd, configPath }, resolvedPath: configPath }
            });
            scope.assert.deepEqual(original.runnerErrors, []);
            scope.assert.equal(original.status, 'passed');
            if (original.status === 'passed') {
                await scope.assert(assertFamilyReplay, project);
            }
            return scope.assert.collect();
        }
    }) ]
);
