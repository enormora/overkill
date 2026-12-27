import { suite, test } from '@overkill-dev/test';

import { frozenMicrotestPolicy } from '../../test-support/frozen-microtest-policy.ts';
import { policyResolverProcess } from '../../test-support/policy-resolver-process.ts';
import { requestMutationPolicy } from './mutation-policy-process.ts';

const initialization = {
    sandbox: null,
    cwd: '/project',
    settings: {
        freshState: false,
        artifactPersistence: 'off',
        seed: '42',
        configPath: null,
        paths: [],
        profile: null
    },
    signal: AbortSignal.any([])
} as const;

export const testNode = suite('mutation policy process', [
    test('accepts a policy delivered after the resolver exits', async function (scope) {
        const policy = await frozenMicrotestPolicy();
        const start = policyResolverProcess([
            { name: 'exit', code: 0 },
            { name: 'message', message: { kind: 'policy', policy } },
            { name: 'close', code: 0 }
        ]);
        scope.assert.deepEqual<unknown, unknown>(await requestMutationPolicy(initialization, start), policy);
        return scope.assert.collect();
    }),
    test('reports the exit status of a resolver that closes without a policy', async function (scope) {
        const start = policyResolverProcess([ { name: 'exit', code: 3 }, { name: 'close', code: 3 } ]);
        await scope.assert.rejects(async function () {
            return await requestMutationPolicy(initialization, start);
        }, { message: 'Mutation policy resolver exited without a result (3, null).' });
        return scope.assert.collect();
    })
]);
