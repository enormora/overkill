import { z } from 'zod/v4';

const childArgumentsSchema = z.array(z.string());
const childProcessSchema = z.strictObject({ kind: z.literal('child'), nodeArguments: childArgumentsSchema });

export const hostProcessSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('direct') }),
    childProcessSchema
]);

export const portableRunEngineSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('default') }),
    z.strictObject({
        exportKind: z.enum([ 'getter', 'value' ]),
        exportName: z.string(),
        kind: z.literal('module'),
        moduleUrl: z.string()
    })
]);
