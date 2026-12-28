import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export {
    brandTranscriptView,
    createTranscriptStore,
    isTranscriptView,
    runWithTranscriptScope
} from '../../transcript/transcript-store.ts';
export type {
    TranscriptEntry,
    TranscriptScope,
    TranscriptStore,
    TranscriptView
} from '../../transcript/transcript-store.ts';
