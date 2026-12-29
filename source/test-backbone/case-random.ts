import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { uniformInt } from 'pure-rand/distribution/uniformInt';
import type { RandomGenerator } from 'pure-rand/types/RandomGenerator';
import { workIdentityKey, type WorkId } from './identity.ts';
import { createRandomStream, splitRandomStream } from './random-stream.ts';
import type { TestRandom } from './test-scope.ts';

export type CaseRandomContext = { readonly seed: bigint; readonly work: WorkId; };

const maximumByte = 255;
const uuidBytes = 16;
const uuidVersionIndex = 6;
const uuidVariantIndex = 8;
const uuidVersionRange = 16;
const uuidVersion = 0x40;
const uuidVariantRange = 64;
const uuidVariant = 0x80;
const uuidFirstSegmentLength = 8;
const uuidMiddleSegmentLength = 4;
const uuidLastSegmentLength = 12;
const uuidSegments = [
    uuidFirstSegmentLength,
    uuidMiddleSegmentLength,
    uuidMiddleSegmentLength,
    uuidMiddleSegmentLength,
    uuidLastSegmentLength
];

export function deriveCaseSeed(seed: bigint, work: WorkId): bigint {
    const identity = JSON.stringify([ 'case-seed-v1', seed.toString(), workIdentityKey(work) ]);
    const digest = sha256(utf8ToBytes(identity));
    const view = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
    return view.getBigUint64(0);
}

function randomHandle(source: RandomGenerator | bigint): TestRandom {
    let generator = source;
    function randomStream(): RandomGenerator {
        if (typeof generator === 'bigint') {
            generator = createRandomStream(generator);
        }
        return generator;
    }
    function integer(minimum: number, maximum: number): number {
        if (!Number.isSafeInteger(minimum) || !Number.isSafeInteger(maximum) || minimum > maximum) {
            throw new RangeError('Random integer bounds must be ordered safe integers.');
        }
        return uniformInt(randomStream(), minimum, maximum);
    }
    function bytes(length: number): Uint8Array {
        if (!Number.isSafeInteger(length) || length < 0) {
            throw new RangeError('Random byte length must be a nonnegative safe integer.');
        }
        return Uint8Array.from({ length }, function randomByte() {
            return integer(0, maximumByte);
        });
    }
    return {
        integer,
        bytes,
        pick(values) {
            if (values.length === 0) {
                throw new RangeError('Cannot pick from an empty collection.');
            }
            const index = integer(0, values.length - 1);
            const choice = values.slice(index, index + 1).values().next();
            if (choice.done === true) {
                throw new RangeError('Cannot pick from an empty collection.');
            }
            return choice.value;
        },
        uuid() {
            const value = bytes(uuidBytes);
            const view = new DataView(value.buffer, value.byteOffset, value.byteLength);
            view.setUint8(uuidVersionIndex, view.getUint8(uuidVersionIndex) % uuidVersionRange + uuidVersion);
            view.setUint8(uuidVariantIndex, view.getUint8(uuidVariantIndex) % uuidVariantRange + uuidVariant);
            const hex = bytesToHex(value);
            let offset = 0;
            return uuidSegments
                .map(function uuidSegment(length) {
                    const start = offset;
                    offset += length;
                    return hex.slice(start, offset);
                })
                .join('-');
        },
        split() {
            const [ first, second ] = splitRandomStream(randomStream());
            return [ randomHandle(first), randomHandle(second) ];
        }
    };
}

export const createTestRandom: (seed: bigint) => TestRandom = randomHandle;
