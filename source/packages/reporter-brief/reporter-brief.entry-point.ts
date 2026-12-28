import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export { createBriefFinalResultReporter } from '../../reporters/brief-final-result-reporter.ts';
export { createBriefReporter } from '../../reporters/brief-reporter.ts';
export type { BriefReporterSinks } from '../../reporters/brief-reporter-rendering.ts';
