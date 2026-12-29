import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export { throwingTest } from './throwing-test-authoring.ts';
export type {
    ThrowingTestAuthor,
    ThrowingTestDefinition
} from './throwing-test-authoring.ts';
export type {
    ThrowingTestBody,
    ThrowingTestScope
} from '../engine/test-backbone.entry-point.ts';
