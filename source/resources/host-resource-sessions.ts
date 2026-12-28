import { startResourceReferenceSession } from './resource-reference-session.ts';
import { createStartResources, type StartResources } from './resource-session.ts';
import { createStartRuntime, type StartRuntime } from './runtime-lifecycle.ts';

export const startResources: StartResources = createStartResources(startResourceReferenceSession);
export const startRuntime: StartRuntime = createStartRuntime(startResourceReferenceSession);
