import { defineDocumentRuntime } from '../packages/resources/resource-composition.entry-point.ts';
import {
    defineResource,
    type EmptyResourceDependencies,
    type RuntimeDefinition
} from '../packages/resources/resources.entry-point.ts';
import type { DocumentTestRequest, RemoteCaseResult } from '../test-backbone/remote-case-body.ts';

const pageDimensions = { place: 'page' };
type RecordingPage = {
    readonly runtime: RuntimeDefinition<'page', typeof pageDimensions, EmptyResourceDependencies>;
    readonly events: readonly string[];
};

export function createRecordingPage(): RecordingPage {
    const events: string[] = [];
    const browserProcess = defineResource({
        name: 'synthetic browser process',
        scope: 'shared-per-worker',
        requirements: [],
        acquire() {
            events.push('browser started');
            return 'process';
        },
        dispose() {
            events.push('browser closed');
        }
    });
    const document = defineResource({
        name: 'synthetic document',
        scope: 'per-case',
        requirements: [],
        dependencies: { browserProcess },
        acquire() {
            events.push('page opened');
            return {
                async runTest({ work }: DocumentTestRequest): Promise<RemoteCaseResult> {
                    events.push(`${work.case.title} ran in page`);
                    return { kind: 'completed', outcome: { kind: 'pass' }, runnerErrors: [] };
                }
            };
        },
        dispose() {
            events.push('page closed');
        }
    });
    return { events, runtime: defineDocumentRuntime({ name: 'page', dimensions: pageDimensions, document }) };
}
