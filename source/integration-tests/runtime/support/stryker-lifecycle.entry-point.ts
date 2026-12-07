import { performReusedMutationLifecycle } from './stryker-lifecycle-fixture.ts';

await using cleanup = new AsyncDisposableStack();
const clean = await performReusedMutationLifecycle(function registerDisposal(dispose) {
    cleanup.defer(dispose);
});
process.stdout.write(JSON.stringify(clean));
