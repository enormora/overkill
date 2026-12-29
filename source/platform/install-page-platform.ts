import { createPagePlatform } from './page-platform.ts';
import { installPlatform } from './platform.ts';

declare function reportError(error: unknown): void;

export function installPagePlatform(): void {
    installPlatform(createPagePlatform({
        realm: globalThis,
        readStack() {
            const { stack } = new Error('Call sites');
            return stack;
        },
        warn(text) {
            reportError(new Error(text));
        }
    }));
}
