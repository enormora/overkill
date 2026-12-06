import { Linter } from 'eslint';

function preloadRuleOptionValidation(): void {
    const linter = new Linter();
    linter.verify('', [ { rules: { 'no-debugger': 'error' } } ]);
}

preloadRuleOptionValidation();

const managedParser = Symbol('Managed rule parser');

type ParseResult = {
    readonly ast: unknown;
    readonly scopeManager: unknown;
    readonly services: Readonly<Record<string, unknown>>;
};

type RuleParser = {
    readonly meta: { readonly name: string; };
    readonly parseForESLint: (code: string, options: Readonly<Record<string, unknown>>) => ParseResult;
};
export type ManagedRuleParser = RuleParser & { readonly [managedParser]: true; };
type ParserLifecycle = { readonly cwd: string; readonly close: () => void; };

const lifecycleByParser = new WeakMap<WeakKey, ParserLifecycle>();

function findParserLifecycle(parser: unknown): ParserLifecycle | undefined {
    return typeof parser === 'object' && parser !== null ? lifecycleByParser.get(parser) : undefined;
}

export function manageRuleParser(parser: RuleParser, lifecycle: ParserLifecycle): ManagedRuleParser {
    const managed: ManagedRuleParser = { ...parser, [managedParser]: true };
    lifecycleByParser.set(managed, lifecycle);
    return Object.freeze(managed);
}

export function verifyRuleSource(
    code: string,
    config: readonly Linter.Config[],
    options: Readonly<Linter.LintOptions>
): Linter.LintMessage[] {
    const parser = config
        .findLast(function (layer) {
            return layer.languageOptions?.parser !== undefined;
        })
        ?.languageOptions
        ?.parser;
    const lifecycle = findParserLifecycle(parser);
    const linter = new Linter(lifecycle === undefined ? {} : { cwd: lifecycle.cwd });
    try {
        return linter.verify(code, Array.from(config), options);
    } finally {
        lifecycle?.close();
    }
}
