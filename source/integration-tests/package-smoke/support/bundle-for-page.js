import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { rspack as createCompiler } from '@rspack/core';

const firstArgument = 2;
const [ directory, specifier ] = process.argv.slice(firstArgument);
const entry = join(directory, 'page.js');
await writeFile(entry, `export * from ${JSON.stringify(specifier)};\n`);

const compiler = createCompiler({
    context: directory,
    devtool: false,
    entry,
    mode: 'development',
    output: { path: join(directory, 'bundle') },
    target: [ 'web', 'es2025' ]
});
const stats = await promisify(compiler.run.bind(compiler))().finally(promisify(compiler.close.bind(compiler)));
const { errors } = stats.toJson({ all: false, errors: true });
const messages = errors.map(function readMessage(error) {
    return error.message;
});
process.stdout.write(JSON.stringify(messages));
