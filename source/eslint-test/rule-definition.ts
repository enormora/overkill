import type { Except } from 'type-fest';
import type { Linter, Rule, RuleTester } from 'eslint';
import type { Generator as PropertyGenerator } from '../packages/property/property.entry-point.ts';
import type { Suite } from '../packages/engine/engine.entry-point.ts';
import type { TypeScriptRuleParserOptions } from './typescript-parser.ts';
import type { RuleImplementation } from './rule-implementation.ts';

export type ConfigSelection<Name extends string> = readonly [Name, ...Name[]] | 'all' | 'base';
export type RuleInput = { readonly code: string; readonly options: readonly unknown[]; };
type GenerationSettings = {
    readonly syntax: 'javascript' | 'typescript';
    readonly filename: string;
    readonly convergence: { readonly kind: 'bounded'; readonly maxPasses: number; } | { readonly kind: 'disabled'; };
};
type CustomGeneration = GenerationSettings & { readonly input: PropertyGenerator<RuleInput>; };
export type RuleGeneration = CustomGeneration | GenerationSettings;
type LanguageOptions = NonNullable<Linter.Config['languageOptions']>;
type JavaScriptLanguageOptions = Except<LanguageOptions, 'parser'> & { readonly parser?: never; };
type TypeScriptLanguageOptions = Except<LanguageOptions, 'parser' | 'parserOptions'> & {
    readonly parser: 'typescript';
    readonly parserOptions: Linter.ParserOptions & TypeScriptRuleParserOptions;
};
type RuleLanguageOptions = JavaScriptLanguageOptions | TypeScriptLanguageOptions;
type SharedConfiguration = Readonly<Pick<Linter.Config, 'language' | 'processor' | 'settings'>>;
type LinterConfiguration<Options extends RuleLanguageOptions> = SharedConfiguration & {
    readonly languageOptions?: Options;
};
type GeneratedConfiguration<Options extends RuleLanguageOptions> = LinterConfiguration<Options> & {
    readonly generation: RuleGeneration;
};
export type ESLintTestConfig<
    Options extends RuleLanguageOptions = JavaScriptLanguageOptions
> = GeneratedConfiguration<Options> | LinterConfiguration<Options>;
export type RuleConfigInput = ESLintTestConfig<RuleLanguageOptions>;
export type ResolveRuleConfig = (config: RuleConfigInput) => Linter.Config;
type RuleTesterCaseExclusions = 'after' | 'before' | 'languageOptions' | 'only';
type CaseLanguageOptions<Options extends RuleLanguageOptions> = Pick<LinterConfiguration<Options>, 'languageOptions'>;
type ExampleFields<Case extends RuleTester.ValidTestCase> = Readonly<Except<Case, RuleTesterCaseExclusions>>;
type RuleExample<
    Case extends RuleTester.ValidTestCase,
    Options extends RuleLanguageOptions
> = CaseLanguageOptions<Options> & ExampleFields<Case>;
type SelectedCase<Name extends string, Case> = Case | Case & { readonly configs: ConfigSelection<Name>; };
export type ValidRuleCase<
    Name extends string,
    Options extends RuleLanguageOptions = JavaScriptLanguageOptions
> = SelectedCase<Name, RuleExample<RuleTester.ValidTestCase, Options>> | string;
export type InvalidRuleCase<
    Name extends string,
    Options extends RuleLanguageOptions = JavaScriptLanguageOptions
> = SelectedCase<Name, RuleExample<RuleTester.InvalidTestCase, Options>>;
type RuleSettings<Name extends string, Options extends RuleLanguageOptions> = ESLintTestConfig<Options> & {
    readonly name: string;
    readonly rule: RuleImplementation;
    readonly configs: Readonly<Record<Name, ESLintTestConfig<Options>>>;
    readonly valid: readonly ValidRuleCase<NoInfer<Name>, Options>[];
    readonly invalid: readonly InvalidRuleCase<NoInfer<Name>, Options>[];
};
type SelectedRuleSettings<Name extends string, Options extends RuleLanguageOptions> = RuleSettings<Name, Options> & {
    readonly defaultConfigs: ConfigSelection<NoInfer<Name>>;
};
export type RuleDefinition<
    Name extends string,
    Options extends RuleLanguageOptions = JavaScriptLanguageOptions
> = RuleSettings<Name, Options> | SelectedRuleSettings<Name, Options>;
export type TypeScriptRuleDefinition<Name extends string> = RuleDefinition<Name, RuleLanguageOptions>;
export type NativeRuleDefinition<Name extends string> = Except<TypeScriptRuleDefinition<Name>, 'rule'> & {
    readonly rule: Rule.RuleModule;
};
export type ExampleSource = Readonly<Pick<RuleTester.ValidTestCase, 'code' | 'filename' | 'options'>>;
export type RuleTests = { readonly examples: () => Suite; readonly properties: () => Suite; };
export type ConfiguredExample = {
    readonly title: string;
    readonly configName: string;
    readonly config: readonly Linter.Config[];
    readonly value: ExampleSource;
    readonly run: () => void;
};
export type RuleConfiguration = {
    readonly name: string;
    readonly config: readonly Linter.Config[];
    readonly generation: RuleGeneration;
};
