import { createRunIsolation } from './run-isolated-process.ts';

export const commandLineRunIsolation = createRunIsolation({
    async createSupervisedResolvedRun(request) {
        const { createSupervisedResolvedRun } = await import('./run-supervised-process.ts');
        return await createSupervisedResolvedRun(request);
    },
    async createSupervisedRunResult(execution) {
        const { createSupervisedRunResult } = await import('./run-supervised-process.ts');
        return await createSupervisedRunResult(execution);
    }
});
