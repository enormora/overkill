import { Transform } from 'node:stream';
import { createInterface, type Interface } from 'node:readline';
import type { Socket } from 'node:net';
import type { ReadonlyDeep } from 'type-fest';
import { z } from 'zod/v4';
import { createJsonFrameLimiter } from '../json-frame-limiter.ts';
import { workIdSchema } from '../test-backbone/identity-schema.ts';
import {
    resourceCheckIntervalSchema,
    resourceCheckOwnerSchema,
    resourceCheckSnapshotSchema
} from '../engine/assertion-result-schema.ts';

export const resourceCheckEndpointSchema = z.strictObject({ port: z.number().int().positive(), token: z.string() });
export type ResourceCheckEndpoint = Readonly<z.infer<typeof resourceCheckEndpointSchema>>;
const finalizedSchema = z.strictObject({
    kind: z.literal('finalized'),
    request: z.string(),
    errors: z.array(z.string())
});
const resultSchema = z.strictObject({
    kind: z.literal('result'),
    request: z.string(),
    snapshots: z.array(resourceCheckSnapshotSchema),
    errors: z.array(z.string())
});
const frameSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('flush'), request: z.string() }),
    z.strictObject({ kind: z.literal('admit'), request: z.string(), interval: resourceCheckIntervalSchema }),
    z.strictObject({
        kind: z.literal('register'),
        owner: resourceCheckOwnerSchema,
        resource: z.string(),
        consumers: z.array(workIdSchema)
    }),
    z.strictObject({ kind: z.literal('checkpoint'), snapshot: resourceCheckSnapshotSchema }),
    z.strictObject({
        kind: z.literal('stop'),
        owner: resourceCheckOwnerSchema,
        interval: resourceCheckIntervalSchema,
        cause: z.unknown()
    }),
    z.strictObject({
        kind: z.literal('cancel'),
        work: workIdSchema,
        interval: resourceCheckIntervalSchema,
        cause: z.unknown()
    }),
    z.strictObject({ kind: z.literal('finalize'), request: z.string(), interval: resourceCheckIntervalSchema }),
    z.strictObject({
        kind: z.literal('finalize-owner'),
        request: z.string(),
        owner: resourceCheckOwnerSchema,
        interval: resourceCheckIntervalSchema
    }),
    finalizedSchema,
    resultSchema
]);
export type ResourceCheckFrame = ReadonlyDeep<z.infer<typeof frameSchema>>;
const envelopeSchema = z.strictObject({ token: z.string(), frame: frameSchema });
const frameByteLimit = 1_048_576;
const queuedByteLimit = 4_194_304;
function decodeFrame(line: string, token: string): ResourceCheckFrame {
    const envelope = envelopeSchema.parse(JSON.parse(line));
    if (envelope.token !== token) {
        throw new Error('Resource observation token mismatch.');
    }
    return envelope.frame;
}
type Receive = (frame: ResourceCheckFrame) => Promise<void> | void;
const pendingFrameLimit = 1024;
function observeFrames(socket: Socket, lines: Interface, token: string, receive: Receive): void {
    const pending = new Map<number, Promise<void>>();
    let nextFrameId = 0;

    async function deliverFrame(frame: ResourceCheckFrame, frameId: number): Promise<void> {
        try {
            await receive(frame);
        } catch {
            socket.destroy();
        } finally {
            pending.delete(frameId);
        }
    }

    lines.on('line', function receiveFrame(line) {
        if (pending.size >= pendingFrameLimit) {
            socket.destroy();
            return;
        }
        try {
            const frame = decodeFrame(line, token);
            const frameId = nextFrameId;
            nextFrameId += 1;
            pending.set(frameId, deliverFrame(frame, frameId));
        } catch {
            socket.destroy();
        }
    });
}

export function resourceCheckChannel(
    socket: Socket,
    token: string,
    receive: Receive
): (frame: ResourceCheckFrame) => void {
    const limiter = new Transform({ transform: createJsonFrameLimiter(frameByteLimit, 'Resource check') });
    const lines = createInterface({ input: socket.pipe(limiter), crlfDelay: Number.POSITIVE_INFINITY });
    limiter.on('error', function closeInvalidFrames() {
        socket.destroy();
    });
    socket.on('error', function closeFailedChannel() {
        socket.destroy();
    });
    lines.on('error', function closeInvalidLines() {
        socket.destroy();
    });
    socket.once('close', function closeLines() {
        lines.close();
        limiter.destroy();
    });
    observeFrames(socket, lines, token, receive);
    return function send(frame) {
        const line = `${JSON.stringify({ token, frame })}\n`;
        if (socket.destroyed || Buffer.byteLength(line) > frameByteLimit || socket.writableLength > queuedByteLimit) {
            socket.destroy();
            return;
        }
        socket.write(line);
    };
}
