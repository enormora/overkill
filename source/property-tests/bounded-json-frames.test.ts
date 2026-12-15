import { gen, property } from '@overkill-dev/test/property';
import { createJsonFrameCheck } from '../json-frame-check.ts';

function checkFrameChunks(limit: number, bytes: Uint8Array, chunkSizes: readonly number[]): Buffer | null {
    const checkChunk = createJsonFrameCheck(limit, 'JSON');
    const checked: Uint8Array[] = [];
    let remaining = bytes;
    for (const size of [ ...chunkSizes, bytes.length ]) {
        const chunk = checkChunk(remaining.subarray(0, size));
        if (chunk instanceof Error) {
            return null;
        }
        checked.push(chunk);
        remaining = remaining.subarray(size);
    }
    return Buffer.concat(checked);
}

const character = gen.choice(gen.constant('a'), gen.constant('é'), gen.constant('🦊'), gen.constant('\n'));
const characters = gen.array(character, { minLength: 0, maxLength: 32 });
const chunkSize = gen.integer({ min: 1, max: 15 });
const chunkSizes = gen.array(chunkSize, { minLength: 1, maxLength: 12 });

export const testNode = property({
    title: 'enforces UTF-8 frame lengths across arbitrary chunk boundaries',
    generator: gen.tuple(gen.integer({ min: 1, max: 40 }), characters, chunkSizes),
    settings: { newTrials: 300, maxAutomaticEdges: 24, maxWork: 1_000_000 },
    test([ limit, input, sizes ], sample) {
        const source = input.join('');
        const fits = source.split('\n').every(function fitsByteLimit(frame) {
            return Buffer.byteLength(frame) <= limit;
        });
        const retained = checkFrameChunks(limit, Buffer.from(source), sizes);
        sample.assert.equal(retained?.toString() ?? null, fits ? source : null);
        return sample.assert.collect();
    }
});
