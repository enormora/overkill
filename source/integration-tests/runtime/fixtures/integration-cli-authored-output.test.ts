import { createTestFacade } from '@overkill-dev/test';

process.stdout.write('authored collection output\n');

const integration = createTestFacade({ annotations: { tags: [ 'output' ] }, controls: {} });

export const testNode = integration.test({
    body(scope) {
        process.stdout.write('authored standard output\n');
        process.stderr.write('authored standard error\n');
        scope.assert.true(true);

        return scope.assert.collect();
    },
    annotations: {},
    controls: { capture: 'live' },
    title: 'forwards authored output'
});
