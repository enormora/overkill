import { loadInstalledExpect } from '../../browser/installed-expect.ts';
import { createPageChecks, type PageChecks } from '../../browser/page-checks.ts';
import { installNodePlatform } from '../../platform/install-node-platform.ts';

installNodePlatform();

export const onPage: PageChecks = createPageChecks(loadInstalledExpect);

export type { PageChecks, WaitingCheck, WaitLimits } from '../../browser/page-checks.ts';
export type { ExpectedAttribute } from '../../browser/page-expectation.ts';
