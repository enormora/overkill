import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from '@stryker-mutator/api/logging';
import { z } from 'zod/v4';

function isLoggingEnabled(): boolean {
    return false;
}

function discardMessage(): void {
    return undefined;
}

const logger: Logger = {
    debug: discardMessage,
    error: discardMessage,
    fatal: discardMessage,
    info: discardMessage,
    trace: discardMessage,
    warn: discardMessage,
    isDebugEnabled: isLoggingEnabled,
    isErrorEnabled: isLoggingEnabled,
    isFatalEnabled: isLoggingEnabled,
    isInfoEnabled: isLoggingEnabled,
    isTraceEnabled: isLoggingEnabled,
    isWarnEnabled: isLoggingEnabled
};

export const booleanSubject = 'export function value() { return true; }';

const subjectFileName = 'subject.mjs';
const booleanMutantSchema = z.looseObject({ id: z.string(), mutatorName: z.literal('BooleanLiteral') }).readonly();
const subjectSchema = z.object({
    content: z.string(),
    mutants: z.tuple([ booleanMutantSchema ]).rest(booleanMutantSchema)
});
type InstrumentedSubject = Readonly<z.infer<typeof subjectSchema>>;
type BooleanMutant = z.output<typeof booleanMutantSchema> & { readonly fileName: string; };
type SubjectSource = { readonly name: string; readonly content: string; readonly mutate: boolean; };
type InstrumentationOptions = {
    readonly excludedMutations: readonly string[];
    readonly ignorers: readonly string[];
    readonly plugins: null;
};
type InstrumentedFiles = {
    readonly files: readonly { readonly content: string; }[];
    readonly mutants: readonly { readonly mutatorName: string; }[];
};
type SubjectInstrumenter = {
    readonly instrument: (
        files: readonly SubjectSource[],
        options: InstrumentationOptions
    ) => Promise<InstrumentedFiles>;
};
type InstrumenterModule = { readonly Instrumenter: new (logger: Logger) => SubjectInstrumenter; };
const subjects = new Map<string, Promise<InstrumentedSubject>>();

async function instrumentSubject(source: string): Promise<InstrumentedSubject> {
    const url = import.meta.resolve('@stryker-mutator/instrumenter');
    const { Instrumenter } = await import(url) as InstrumenterModule;
    const instrumenter = new Instrumenter(logger);
    const result = await instrumenter.instrument(
        [ { name: subjectFileName, content: source, mutate: true } ],
        { excludedMutations: [ 'BlockStatement' ], ignorers: [], plugins: null }
    );
    const mutants = result.mutants.filter(function isBooleanMutant(candidate) {
        return candidate.mutatorName === 'BooleanLiteral';
    });
    return subjectSchema.parse({ content: result.files[0]?.content, mutants });
}

export async function writeInstrumentedBooleanMutants(
    directory: string,
    source: string
): Promise<readonly [BooleanMutant, ...BooleanMutant[]]> {
    const preparation = subjects.get(source) ?? instrumentSubject(source);
    subjects.set(source, preparation);
    const { content, mutants } = await preparation;
    const [ first, ...rest ] = mutants;
    const fileName = join(directory, subjectFileName);
    await writeFile(fileName, content);
    return [
        { ...first, fileName },
        ...rest.map(function rebaseMutant(mutant) {
            return { ...mutant, fileName };
        })
    ];
}

export async function writeInstrumentedSubject(directory: string, source: string): Promise<string> {
    const [ mutant ] = await writeInstrumentedBooleanMutants(directory, source);
    return JSON.stringify(mutant);
}
