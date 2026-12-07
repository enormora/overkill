import type { JsonValue } from 'type-fest';
import type { RunExecutionLifecycle } from '../../../packages/run/run.entry-point.ts';
import { parseRunSelection } from '../../../run/run-selection-schema.ts';

export async function createMutationSelectionLifecycle(data: JsonValue): Promise<RunExecutionLifecycle> {
    const selection = parseRunSelection(data);
    return {
        async select() {
            return selection;
        },
        async beforeCases() {
            return undefined;
        },
        async enterCase() {
            return undefined;
        },
        async completeCase() {
            return 'continue';
        },
        snapshot() {
            return null;
        },
        async dispose() {
            return undefined;
        }
    };
}
