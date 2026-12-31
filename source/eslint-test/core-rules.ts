/* eslint-disable sonarjs/deprecation -- ESLint has no supported way to load its core rules before file access is revoked. */
import { builtinRules } from 'eslint/use-at-your-own-risk';

export function retainLoadedCoreRules(): void {
    for (const [ name, rule ] of builtinRules) {
        Map.prototype.set.call(builtinRules, name, function readLoadedRule() {
            return rule;
        });
    }
}
