import type { Except } from 'type-fest';
import type { ProjectWorkerPoolExecution } from '../config/schema.ts';
import type { MicrotestExecution, MicrotestProcessModel } from '../config/types.ts';
import type { BuiltinFamilyId } from '../engine/builtin-test-families.ts';

type Family = BuiltinFamilyId | 'type-test';
type Route = 'cli' | 'engine' | 'runner';
type Execution = MicrotestExecution | ProjectWorkerPoolExecution;
type RuntimeWorkload = 'assertions' | 'async' | 'repeated' | 'resident' | 'resources' | 'straggler';
const cliWorkloads = [
    'list',
    'list-filtered',
    'list-with-locations',
    'report-quiet',
    'report-line',
    'report-dot',
    'report-dot-pty',
    'report-line-progress-pty',
    'report-brief',
    'report-line-failure',
    'report-github-failure',
    'run-control',
    'run-timings',
    'run-coverage'
] as const;
type CliWorkload = typeof cliWorkloads[number];
type Workload =
    CliWorkload |
    RuntimeWorkload |
    'artifact' |
    'compiler' |
    'recursive-find' |
    'recursive-find-suite' |
    'sampling';

type PerformanceLimits = Readonly<Record<string, number>>;
type ExecutionLimits = {
    readonly wallMicroseconds: number;
    readonly cpuMicroseconds: number;
    readonly peakResidentBytes: number;
};

type Scenario = {
    readonly id: string;
    readonly limits: PerformanceLimits;
    readonly execution: Execution;
    readonly workload: Workload;
    readonly hosted: boolean;
};

export type PerformanceCase = {
    readonly id: string;
    readonly shape: string;
    readonly scenario: string;
    readonly family: Family;
    readonly route: Route;
    readonly files: number;
    readonly suitesPerFile: number;
    readonly casesPerSuite: number;
    readonly execution: Execution;
    readonly workload: Workload;
    readonly hosted: boolean;
    readonly limits: PerformanceLimits;
};

const routes = [ 'engine', 'runner', 'cli' ] as const;
const one = { name: 'one', files: 1, suitesPerFile: 1, casesPerSuite: 1 } as const;
const many = { name: 'many-files', files: 8, suitesPerFile: 1, casesPerSuite: 4 } as const;
const shapes = [ one, { name: 'many-suites', files: 1, suitesPerFile: 8, casesPerSuite: 4 }, many ] as const;
const concurrentCases = 4;
const workers = 2;
const workerPool: ProjectWorkerPoolExecution = {
    processModel: 'worker-pool',
    scheduling: 'serial',
    maxConcurrency: 1,
    maxWorkers: workers,
    workDistribution: { mode: 'file' },
    workerLifecycle: 'reuse',
    dispatchPolicy: 'static-assignment',
    assignmentPolicy: 'stable',
    hedging: { mode: 'off' }
};

function serialProcess(processModel: MicrotestProcessModel): MicrotestExecution {
    return { processModel, scheduling: 'serial', maxConcurrency: 1 };
}

function matrixCase(family: Family, route: Route, shape: typeof shapes[number], scenario: Scenario): PerformanceCase {
    return {
        id: [ family, route, shape.name, scenario.id ].join('-'),
        shape: shape.name,
        scenario: scenario.id,
        family,
        route,
        files: shape.files,
        suitesPerFile: shape.suitesPerFile,
        casesPerSuite: shape.casesPerSuite,
        execution: scenario.execution,
        workload: scenario.workload,
        hosted: scenario.hosted,
        limits: scenario.limits
    };
}

type FamilyLimits = Readonly<Record<typeof shapes[number]['name'], Readonly<Record<Route, ExecutionLimits>>>>;

function familyCases(family: Family, workload: Workload, limits: FamilyLimits): PerformanceCase[] {
    return shapes.flatMap(function shapeCases(shape) {
        return routes.map(function (route) {
            const model = route === 'engine' ? 'in-process' : 'supervised-process';
            return matrixCase(family, route, shape, {
                id: 'serial',
                workload,
                execution: serialProcess(model),
                hosted: false,
                limits: limits[shape.name][route]
            });
        });
    });
}

const microtestLimits: FamilyLimits = {
    one: {
        engine: { wallMicroseconds: 17, cpuMicroseconds: 25, peakResidentBytes: 140_000_000 },
        runner: { wallMicroseconds: 49, cpuMicroseconds: 69, peakResidentBytes: 170_000_000 },
        cli: { wallMicroseconds: 140, cpuMicroseconds: 75, peakResidentBytes: 180_000_000 }
    },
    'many-suites': {
        engine: { wallMicroseconds: 40, cpuMicroseconds: 24, peakResidentBytes: 140_000_000 },
        runner: { wallMicroseconds: 100, cpuMicroseconds: 77, peakResidentBytes: 200_000_000 },
        cli: { wallMicroseconds: 180, cpuMicroseconds: 82, peakResidentBytes: 180_000_000 }
    },
    'many-files': {
        engine: { wallMicroseconds: 52, cpuMicroseconds: 25, peakResidentBytes: 150_000_000 },
        runner: { wallMicroseconds: 190, cpuMicroseconds: 82, peakResidentBytes: 200_000_000 },
        cli: { wallMicroseconds: 210, cpuMicroseconds: 83, peakResidentBytes: 180_000_000 }
    }
};

const integrationLimits: FamilyLimits = {
    one: {
        engine: { wallMicroseconds: 47, cpuMicroseconds: 24, peakResidentBytes: 140_000_000 },
        runner: { wallMicroseconds: 150, cpuMicroseconds: 74, peakResidentBytes: 170_000_000 },
        cli: { wallMicroseconds: 180, cpuMicroseconds: 72, peakResidentBytes: 170_000_000 }
    },
    'many-suites': {
        engine: { wallMicroseconds: 57, cpuMicroseconds: 28, peakResidentBytes: 150_000_000 },
        runner: { wallMicroseconds: 290, cpuMicroseconds: 83, peakResidentBytes: 220_000_000 },
        cli: { wallMicroseconds: 300, cpuMicroseconds: 85, peakResidentBytes: 210_000_000 }
    },
    'many-files': {
        engine: { wallMicroseconds: 130, cpuMicroseconds: 29, peakResidentBytes: 150_000_000 },
        runner: { wallMicroseconds: 330, cpuMicroseconds: 89, peakResidentBytes: 230_000_000 },
        cli: { wallMicroseconds: 360, cpuMicroseconds: 88, peakResidentBytes: 200_000_000 }
    }
};

const propertyLimits: FamilyLimits = {
    one: {
        engine: { wallMicroseconds: 50, cpuMicroseconds: 27, peakResidentBytes: 150_000_000 },
        runner: { wallMicroseconds: 91, cpuMicroseconds: 82, peakResidentBytes: 180_000_000 },
        cli: { wallMicroseconds: 58, cpuMicroseconds: 82, peakResidentBytes: 180_000_000 }
    },
    'many-suites': {
        engine: { wallMicroseconds: 33, cpuMicroseconds: 47, peakResidentBytes: 210_000_000 },
        runner: { wallMicroseconds: 89, cpuMicroseconds: 150, peakResidentBytes: 230_000_000 },
        cli: { wallMicroseconds: 120, cpuMicroseconds: 140, peakResidentBytes: 240_000_000 }
    },
    'many-files': {
        engine: { wallMicroseconds: 43, cpuMicroseconds: 47, peakResidentBytes: 210_000_000 },
        runner: { wallMicroseconds: 130, cpuMicroseconds: 140, peakResidentBytes: 230_000_000 },
        cli: { wallMicroseconds: 87, cpuMicroseconds: 150, peakResidentBytes: 230_000_000 }
    }
};

const typeTestLimits: FamilyLimits = {
    one: {
        engine: { wallMicroseconds: 150, cpuMicroseconds: 230, peakResidentBytes: 540_000_000 },
        runner: { wallMicroseconds: 310, cpuMicroseconds: 510, peakResidentBytes: 530_000_000 },
        cli: { wallMicroseconds: 380, cpuMicroseconds: 570, peakResidentBytes: 530_000_000 }
    },
    'many-suites': {
        engine: { wallMicroseconds: 160, cpuMicroseconds: 240, peakResidentBytes: 540_000_000 },
        runner: { wallMicroseconds: 340, cpuMicroseconds: 550, peakResidentBytes: 530_000_000 },
        cli: { wallMicroseconds: 380, cpuMicroseconds: 580, peakResidentBytes: 530_000_000 }
    },
    'many-files': {
        engine: { wallMicroseconds: 160, cpuMicroseconds: 240, peakResidentBytes: 530_000_000 },
        runner: { wallMicroseconds: 70, cpuMicroseconds: 89, peakResidentBytes: 530_000_000 },
        cli: { wallMicroseconds: 64, cpuMicroseconds: 110, peakResidentBytes: 530_000_000 }
    }
};

const benchmarkLimits: FamilyLimits = {
    one: {
        engine: { wallMicroseconds: 28, cpuMicroseconds: 36, peakResidentBytes: 160_000_000 },
        runner: { wallMicroseconds: 82, cpuMicroseconds: 97, peakResidentBytes: 180_000_000 },
        cli: { wallMicroseconds: 63, cpuMicroseconds: 87, peakResidentBytes: 180_000_000 }
    },
    'many-suites': {
        engine: { wallMicroseconds: 60, cpuMicroseconds: 47, peakResidentBytes: 170_000_000 },
        runner: { wallMicroseconds: 110, cpuMicroseconds: 110, peakResidentBytes: 210_000_000 },
        cli: { wallMicroseconds: 77, cpuMicroseconds: 98, peakResidentBytes: 210_000_000 }
    },
    'many-files': {
        engine: { wallMicroseconds: 45, cpuMicroseconds: 39, peakResidentBytes: 170_000_000 },
        runner: { wallMicroseconds: 110, cpuMicroseconds: 92, peakResidentBytes: 210_000_000 },
        cli: { wallMicroseconds: 93, cpuMicroseconds: 99, peakResidentBytes: 210_000_000 }
    }
};

type AsyncStrategy = `${MicrotestProcessModel}-${'concurrent' | 'serial'}`;
type AsyncLimits = Readonly<
    Record<
        'microtest' | 'property',
        Readonly<Record<'cli' | 'runner', Readonly<Record<AsyncStrategy, ExecutionLimits>>>>
    >
>;

const asyncLimits: AsyncLimits = {
    microtest: {
        runner: {
            'in-process-serial': { wallMicroseconds: 43, cpuMicroseconds: 53, peakResidentBytes: 200_000_000 },
            'in-process-concurrent': { wallMicroseconds: 38, cpuMicroseconds: 47, peakResidentBytes: 200_000_000 },
            'supervised-process-serial': { wallMicroseconds: 75, cpuMicroseconds: 80, peakResidentBytes: 200_000_000 },
            'supervised-process-concurrent': {
                wallMicroseconds: 61,
                cpuMicroseconds: 84,
                peakResidentBytes: 200_000_000
            }
        },
        cli: {
            'in-process-serial': { wallMicroseconds: 34, cpuMicroseconds: 46, peakResidentBytes: 210_000_000 },
            'in-process-concurrent': { wallMicroseconds: 34, cpuMicroseconds: 44, peakResidentBytes: 200_000_000 },
            'supervised-process-serial': { wallMicroseconds: 55, cpuMicroseconds: 79, peakResidentBytes: 180_000_000 },
            'supervised-process-concurrent': {
                wallMicroseconds: 52,
                cpuMicroseconds: 78,
                peakResidentBytes: 180_000_000
            }
        }
    },
    property: {
        runner: {
            'in-process-serial': { wallMicroseconds: 47, cpuMicroseconds: 64, peakResidentBytes: 250_000_000 },
            'in-process-concurrent': { wallMicroseconds: 48, cpuMicroseconds: 67, peakResidentBytes: 250_000_000 },
            'supervised-process-serial': { wallMicroseconds: 84, cpuMicroseconds: 140, peakResidentBytes: 230_000_000 },
            'supervised-process-concurrent': {
                wallMicroseconds: 81,
                cpuMicroseconds: 130,
                peakResidentBytes: 240_000_000
            }
        },
        cli: {
            'in-process-serial': { wallMicroseconds: 51, cpuMicroseconds: 67, peakResidentBytes: 250_000_000 },
            'in-process-concurrent': { wallMicroseconds: 48, cpuMicroseconds: 64, peakResidentBytes: 250_000_000 },
            'supervised-process-serial': {
                wallMicroseconds: 120,
                cpuMicroseconds: 140,
                peakResidentBytes: 230_000_000
            },
            'supervised-process-concurrent': {
                wallMicroseconds: 85,
                cpuMicroseconds: 140,
                peakResidentBytes: 230_000_000
            }
        }
    }
};

function asyncCases(family: 'microtest' | 'property'): PerformanceCase[] {
    const models = [ 'in-process', 'supervised-process' ] as const;
    const schedules = [ 'serial', 'concurrent' ] as const;
    return ([ 'runner', 'cli' ] as const).flatMap(function routeCases(route) {
        return models.flatMap(function modelCases(processModel) {
            return schedules.map(function schedulingCase(scheduling) {
                return matrixCase(family, route, many, {
                    id: `${processModel}-${scheduling}`,
                    workload: 'async',
                    execution: {
                        processModel,
                        scheduling,
                        maxConcurrency: scheduling === 'serial' ? 1 : concurrentCases
                    },
                    hosted: false,
                    limits: asyncLimits[family][route][`${processModel}-${scheduling}`]
                });
            });
        });
    });
}

const integrationScenarios: readonly (Scenario & { readonly route: 'cli' | 'runner'; })[] = [
    {
        id: 'concurrent',
        workload: 'resources',
        route: 'runner',
        hosted: false,
        limits: { wallMicroseconds: 53, cpuMicroseconds: 71, peakResidentBytes: 220_000_000 },
        execution: { processModel: 'supervised-process', scheduling: 'concurrent', maxConcurrency: concurrentCases }
    },
    {
        id: 'pool-file-reuse',
        workload: 'resources',
        route: 'runner',
        hosted: false,
        limits: { wallMicroseconds: 64, cpuMicroseconds: 96, peakResidentBytes: 350_000_000 },
        execution: workerPool
    },
    {
        id: 'pool-resident-memory',
        workload: 'resident',
        route: 'runner',
        hosted: true,
        limits: { sampledResidentBytes: 820_000_000 },
        execution: { ...workerPool, scheduling: 'concurrent', maxConcurrency: concurrentCases }
    },
    {
        id: 'pool-file-fresh',
        workload: 'resources',
        route: 'cli',
        hosted: false,
        limits: { wallMicroseconds: 99, cpuMicroseconds: 150, peakResidentBytes: 320_000_000 },
        execution: { ...workerPool, workerLifecycle: 'fresh-worker-per-unit' }
    },
    {
        id: 'pool-case-fresh',
        workload: 'resources',
        route: 'runner',
        hosted: false,
        limits: { wallMicroseconds: 160, cpuMicroseconds: 310, peakResidentBytes: 310_000_000 },
        execution: {
            ...workerPool,
            workDistribution: { mode: 'case' },
            workerLifecycle: 'fresh-worker-per-unit',
            assignmentPolicy: 'case-count-balanced'
        }
    },
    {
        id: 'hosted-pool-group',
        workload: 'resources',
        route: 'runner',
        hosted: true,
        limits: { wallMicroseconds: 70, cpuMicroseconds: 130, peakResidentBytes: 230_000_000 },
        execution: {
            ...workerPool,
            scheduling: 'concurrent',
            maxConcurrency: concurrentCases,
            dispatchPolicy: 'dynamic-lease',
            workDistribution: {
                mode: 'group',
                unmatched: 'reject',
                groups: [ { name: 'all', fileSets: [ 'cases' ], granularity: 'case' } ]
            }
        }
    },
    {
        id: 'pool-history-hedging',
        workload: 'straggler',
        route: 'runner',
        hosted: false,
        limits: { wallMicroseconds: 59, cpuMicroseconds: 93, peakResidentBytes: 340_000_000 },
        execution: {
            ...workerPool,
            dispatchPolicy: 'dynamic-lease',
            workDistribution: { mode: 'case' },
            assignmentPolicy: 'duration-history-balanced',
            hedging: { mode: 'on', durationMultiplier: 1.5, minimumDelayMilliseconds: 5 }
        }
    }
];

const cliLimits: Readonly<Record<CliWorkload, PerformanceLimits>> = {
    list: { wallMicroseconds: 29, cpuMicroseconds: 40, peakResidentBytes: 180_000_000 },
    'list-filtered': { wallMicroseconds: 29, cpuMicroseconds: 40, peakResidentBytes: 170_000_000 },
    'list-with-locations': { wallMicroseconds: 32, cpuMicroseconds: 39, peakResidentBytes: 180_000_000 },
    'report-quiet': { wallMicroseconds: 34, cpuMicroseconds: 45, peakResidentBytes: 200_000_000 },
    'report-line': { wallMicroseconds: 35, cpuMicroseconds: 47, peakResidentBytes: 210_000_000 },
    'report-dot': { wallMicroseconds: 40, cpuMicroseconds: 48, peakResidentBytes: 210_000_000 },
    'report-dot-pty': {
        startupMilliseconds: 0.038,
        durationMicroseconds: 43,
        processCpuTotalMicroseconds: 48,
        processMaximumResidentSetBytes: 210_000_000
    },
    'report-line-progress-pty': {
        startupMilliseconds: 0.042,
        durationMicroseconds: 47,
        processCpuTotalMicroseconds: 46,
        processMaximumResidentSetBytes: 210_000_000
    },
    'report-brief': { wallMicroseconds: 42, cpuMicroseconds: 46, peakResidentBytes: 210_000_000 },
    'report-line-failure': { wallMicroseconds: 51, cpuMicroseconds: 50, peakResidentBytes: 210_000_000 },
    'report-github-failure': { wallMicroseconds: 37, cpuMicroseconds: 48, peakResidentBytes: 210_000_000 },
    'run-control': { wallMicroseconds: 34, cpuMicroseconds: 48, peakResidentBytes: 200_000_000 },
    'run-timings': { wallMicroseconds: 41, cpuMicroseconds: 47, peakResidentBytes: 210_000_000 },
    'run-coverage': { wallMicroseconds: 43, cpuMicroseconds: 58, peakResidentBytes: 240_000_000 }
};

const inProcessCompiler: Except<Scenario, 'limits'> = {
    id: 'in-process',
    workload: 'compiler',
    execution: serialProcess('in-process'),
    hosted: false
};

export const performanceCases: readonly PerformanceCase[] = [
    ...familyCases('microtest', 'assertions', microtestLimits),
    ...familyCases('integration', 'resources', integrationLimits),
    ...familyCases('property', 'assertions', propertyLimits),
    ...familyCases('type-test', 'compiler', typeTestLimits),
    matrixCase('type-test', 'cli', one, {
        id: 'recursive-find',
        workload: 'recursive-find',
        execution: serialProcess('supervised-process'),
        hosted: false,
        limits: { wallMicroseconds: 270, cpuMicroseconds: 290, sampledResidentBytes: 1_100_000_000 }
    }),
    matrixCase('type-test', 'cli', one, {
        id: 'recursive-find-suite',
        workload: 'recursive-find-suite',
        execution: serialProcess('supervised-process'),
        hosted: false,
        limits: { wallMicroseconds: 220, cpuMicroseconds: 300, sampledResidentBytes: 1_100_000_000 }
    }),
    ...familyCases('benchmark', 'sampling', benchmarkLimits),
    ...asyncCases('microtest'),
    ...asyncCases('property'),
    ...cliWorkloads.map(function cliCase(workload) {
        return matrixCase('microtest', 'cli', many, {
            id: workload,
            workload,
            execution: serialProcess('in-process'),
            hosted: false,
            limits: cliLimits[workload]
        });
    }),
    ...integrationScenarios.map(function integrationCase(scenario) {
        return matrixCase('integration', scenario.route, many, scenario);
    }),
    matrixCase('microtest', 'engine', many, {
        id: 'warm-batch',
        workload: 'repeated',
        execution: serialProcess('in-process'),
        hosted: false,
        limits: {
            wallMicroseconds: 41,
            cpuMicroseconds: 53,
            peakResidentBytes: 190_000_000,
            warmWallMicroseconds: 22,
            warmCpuMicroseconds: 20,
            retainedObjectBytes: 350_000
        }
    }),
    matrixCase('type-test', 'runner', many, {
        ...inProcessCompiler,
        limits: { wallMicroseconds: 51, cpuMicroseconds: 75, peakResidentBytes: 530_000_000 }
    }),
    matrixCase('type-test', 'cli', many, {
        ...inProcessCompiler,
        limits: { wallMicroseconds: 50, cpuMicroseconds: 85, peakResidentBytes: 530_000_000 }
    }),
    matrixCase('benchmark', 'runner', one, {
        id: 'hosted-pool',
        workload: 'sampling',
        execution: workerPool,
        hosted: true,
        limits: { wallMicroseconds: 64, cpuMicroseconds: 87, peakResidentBytes: 220_000_000 }
    }),
    matrixCase('benchmark', 'cli', many, {
        id: 'pool-artifact',
        workload: 'artifact',
        execution: workerPool,
        hosted: false,
        limits: { wallMicroseconds: 83, cpuMicroseconds: 110, peakResidentBytes: 270_000_000 }
    })
];

export function groupPerformanceScenarios(route: Route): readonly (readonly PerformanceCase[])[] {
    const cases = performanceCases.filter(function usesRoute(spec) {
        return spec.route === route;
    });
    const scenarios = Map.groupBy(cases, function scenarioIdentity(spec) {
        return JSON.stringify([ spec.family, spec.scenario ]);
    });
    return Array.from(scenarios.values());
}
