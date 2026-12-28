import { installPagePlatform } from '../../platform/install-page-platform.ts';
import type { RunIfMain } from './authoring-test-data.ts';
import { testFacadeFactory, type CreateTestFacade } from './test-authoring.ts';

installPagePlatform();

export const runIfMain: RunIfMain = async function () {
    return undefined;
};

export const createTestFacade: CreateTestFacade = testFacadeFactory(runIfMain);

export {
    defineMacro,
    defineParameterizedTestBody,
    skippedTest,
    suite,
    table,
    test
} from '../../authoring/test-node-authoring.ts';
export {
    doubleUsage,
    matches,
    rule,
    testAsyncDisposable,
    testAsyncIterable,
    testAsyncIterator,
    testDisposable,
    testDouble,
    testIterable,
    testIterator
} from '../doubles/doubles.entry-point.ts';
export { defineBodyReference } from '../engine/test-backbone.entry-point.ts';
export { defineHarness } from './harness-authoring.ts';
export { createTranscript, recordAsyncSink, recordSink, transcriptUsage } from './interaction-transcript.ts';
