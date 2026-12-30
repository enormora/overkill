import { stripVTControlCharacters } from 'node:util';

export function argumentErrorText(command: string, rejected: string, reason: string): string {
    const marker = ' '.repeat(command.length + 3);
    return [
        'error: found 1 error',
        '',
        `  ${command} ${rejected}`,
        `${marker}^ ${reason}`,
        '',
        '',
        `hint: for more information, try 'overkill ${command} --help'`,
        ''
    ]
        .join('\n');
}

export function helpHeadline(output: string): string | undefined {
    return stripVTControlCharacters(output).split('\n', 1)[0];
}
