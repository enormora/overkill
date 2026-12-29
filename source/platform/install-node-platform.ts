import { nodePlatform } from './node-platform.ts';
import { installPlatform } from './platform.ts';

export function installNodePlatform(): void {
    installPlatform(nodePlatform);
}
