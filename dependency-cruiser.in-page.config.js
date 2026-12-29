export default {
    forbidden: [
        {
            name: 'pages-load-no-node-module',
            severity: 'error',
            from: {},
            to: { dependencyTypes: [ 'core' ] }
        },
        {
            name: 'pages-load-no-host-capability',
            severity: 'error',
            from: {},
            to: { path: '^source/(engine|reporters|run)/' }
        }
    ],
    options: {
        doNotFollow: { path: 'node_modules' },
        moduleSystems: [ 'es6' ],
        tsConfig: { fileName: 'tsconfig.json' },
        tsPreCompilationDeps: false
    }
};
