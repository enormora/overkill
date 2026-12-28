import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { xoroshiro128plusFromState } from 'pure-rand/generator/xoroshiro128plus';
import type { RandomGenerator } from 'pure-rand/types/RandomGenerator';

const stateWordCount = 4;

export function generatorFromDigest(digest: Uint8Array): RandomGenerator {
    const words = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
    const state = Array.from({ length: stateWordCount }, function stateWord(_value, index) {
        return words.getInt32(index * Int32Array.BYTES_PER_ELEMENT);
    });
    const allZero = state.every(function zeroWord(word) {
        return word === 0;
    });
    const initializedState = allZero ? [ 1, 0, 0, 0 ] : state;
    return xoroshiro128plusFromState(initializedState);
}

function seededGenerator(identity: readonly unknown[]): RandomGenerator {
    const encodedIdentity = utf8ToBytes(JSON.stringify(identity));
    return generatorFromDigest(sha256(encodedIdentity));
}

export function createRandomStream(seed: bigint): RandomGenerator {
    return seededGenerator([ 'case-random-v1', seed.toString() ]);
}

export function splitRandomStream(generator: RandomGenerator): readonly [RandomGenerator, RandomGenerator] {
    const state = generator.getState();
    generator.next();
    return [
        seededGenerator([ 'case-random-split-v1', state, 'first' ]),
        seededGenerator([ 'case-random-split-v1', state, 'second' ])
    ];
}
