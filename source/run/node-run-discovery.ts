import { glob, realpath, stat } from 'node:fs/promises';
import { createRunDiscovery } from './run-discovery.ts';
import type { RunDiscovery } from './run-discovery-types.ts';

export function createNodeRunDiscovery(): RunDiscovery {
    return createRunDiscovery({ glob, realpath, stat });
}
