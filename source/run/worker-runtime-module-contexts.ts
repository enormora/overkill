export const workerRuntimeModuleContexts = [
    {
        source: 'module-loading-scope.js',
        name: 'engine-context.mjs',
        owner: 'engine',
        directory: './'
    },
    {
        source: 'run/run-record-versions.js',
        name: 'run-context.mjs',
        owner: 'run',
        directory: './run/'
    },
    {
        source: 'resources/simulated-http-witness.js',
        name: 'resources-context.mjs',
        owner: 'resources',
        directory: './resources/'
    }
] as const;
