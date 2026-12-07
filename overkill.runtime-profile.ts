import { availableParallelism } from 'node:os';

export const runtimeStateDir = 'target/overkill';

const runtimeDirectory = 'source/integration-tests/runtime';

const runtimeFiles = {
    include: [ `${runtimeDirectory}/**/*.test.ts` ],
    exclude: [ `${runtimeDirectory}/fixtures/**` ]
} as const;

const expensiveRuntimeFiles = [
    `${runtimeDirectory}/packages/type-test/adapter.test.ts`,
    `${runtimeDirectory}/runner-stryker-catalog.test.ts`,
    `${runtimeDirectory}/runner-stryker-classification.test.ts`,
    `${runtimeDirectory}/runner-stryker-dry-run.test.ts`,
    `${runtimeDirectory}/runner-stryker-persistence.test.ts`,
    `${runtimeDirectory}/runner-stryker-termination.test.ts`,
    `${runtimeDirectory}/runner-stryker-timeouts.test.ts`
] as const;

const runtimeFileSets = {
    'heavy-runtime': { include: expensiveRuntimeFiles },
    'ordinary-runtime': {
        include: runtimeFiles.include,
        exclude: [ ...runtimeFiles.exclude, ...expensiveRuntimeFiles ]
    }
};

export const concurrency = availableParallelism();

export const integrationPolicy = {
    testFamily: 'integration' as const,
    execution: {
        processModel: 'worker-pool' as const,
        scheduling: 'concurrent' as const,
        maxConcurrency: 1,
        maxWorkers: concurrency,
        workDistribution: { mode: 'file' as const },
        workerLifecycle: 'reuse' as const,
        dispatchPolicy: 'dynamic-lease' as const
    },
    timeouts: {
        collectionMilliseconds: 120_000,
        softMilliseconds: 120_000,
        hardMilliseconds: 125_000
    }
};

export const runtimeProfile = {
    ...integrationPolicy,
    files: { sets: runtimeFileSets },
    execution: {
        ...integrationPolicy.execution,
        workDistribution: {
            mode: 'group',
            unmatched: 'reject',
            groups: [
                { name: 'heavy-runtime', fileSets: [ 'heavy-runtime' ], granularity: 'case' },
                { name: 'ordinary-runtime', fileSets: [ 'ordinary-runtime' ], granularity: 'file' }
            ]
        }
    }
} as const;

export const mutationCampaignFiles = {
    include: [
        'source/integration-tests/mutation-campaigns/runner-mutation-accuracy.test.ts',
        'source/integration-tests/mutation-campaigns/runner-stryker-lifecycle.test.ts'
    ]
} as const;
